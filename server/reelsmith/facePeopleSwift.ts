// RS-1282: the Swift source of the face helper (rs-faces). Kept here as text so it travels inside the desktop app's
// server bundle; facePeopleHelper.ts writes it to ~/.reelsmith/bin and builds it there with swiftc.
// String.raw keeps every backslash as Swift needs it; the source may not contain a backtick or a dollar-brace.
export const FACES_SWIFT = String.raw`// RS-1282: faces and their landmarks on the Neural Engine. Raw BGRA frames of a video come in on stdin (from ffmpeg,
// already upright and SDR); for each frame one JSON line goes out on stdout: the faces Apple Vision found, each with its
// box, the five points a face-recognition crop is aligned on (eyes, nose tip, mouth corners) and Vision's capture quality.
// Pixel coordinates, top-left origin.
//   rs-faces --probe                 → {"supported":true|false}
//   rs-faces <width> <height>
import CoreVideo
import Foundation
import Vision

func fail(_ message: String) -> Never {
  FileHandle.standardError.write(("rs-faces: " + message + "\n").data(using: .utf8)!)
  exit(1)
}

let args = Array(CommandLine.arguments.dropFirst())
if args.first == "--probe" {
  if #available(macOS 12.0, *) { print("{\"supported\":true}") } else { print("{\"supported\":false}") }
  exit(0)
}
guard #available(macOS 12.0, *) else { fail("face landmarks need macOS 12 or later") }
guard args.count >= 2, let W = Int(args[0]), let H = Int(args[1]), W > 0, H > 0 else { fail("usage: rs-faces <width> <height>") }

var made: CVPixelBuffer?
let attributes = [kCVPixelBufferIOSurfacePropertiesKey as String: [String: Any]()] as CFDictionary
guard CVPixelBufferCreate(nil, W, H, kCVPixelFormatType_32BGRA, attributes, &made) == kCVReturnSuccess, let picture = made else {
  fail("no pixel buffer")
}
let frameBytes = W * H * 4
let input = FileHandle.standardInput
var frame = Data(capacity: frameBytes)
let size = CGSize(width: W, height: H)

func readFrame() -> Bool {
  frame.removeAll(keepingCapacity: true)
  while frame.count < frameBytes {
    guard let chunk = try? input.read(upToCount: frameBytes - frame.count), !chunk.isEmpty else { return false }
    frame.append(chunk)
  }
  return true
}

func mean(_ pts: [CGPoint]) -> CGPoint {
  var x: CGFloat = 0, y: CGFloat = 0
  for p in pts { x += p.x; y += p.y }
  return CGPoint(x: x / CGFloat(max(1, pts.count)), y: y / CGFloat(max(1, pts.count)))
}
func px(_ p: CGPoint) -> String { String(format: "[%.1f,%.1f]", p.x, CGFloat(H) - p.y) }

while readFrame() {
  CVPixelBufferLockBaseAddress(picture, [])
  guard let base = CVPixelBufferGetBaseAddress(picture) else { fail("no pixel buffer memory") }
  let stride = CVPixelBufferGetBytesPerRow(picture)
  frame.withUnsafeBytes { raw in
    for y in 0..<H { memcpy(base + y * stride, raw.baseAddress! + y * W * 4, W * 4) }
  }
  CVPixelBufferUnlockBaseAddress(picture, [])
  let landmarks = VNDetectFaceLandmarksRequest()
  let quality = VNDetectFaceCaptureQualityRequest()
  let handler = VNImageRequestHandler(cvPixelBuffer: picture, options: [:])
  var out: [String] = []
  do {
    try handler.perform([landmarks])
    let faces = landmarks.results ?? []
    if !faces.isEmpty {
      quality.inputFaceObservations = faces
      try? handler.perform([quality])
    }
    let rated = quality.results ?? []
    for (i, face) in faces.enumerated() {
      let b = face.boundingBox
      let box = String(format: "[%.1f,%.1f,%.1f,%.1f]", b.minX * CGFloat(W), (1 - b.maxY) * CGFloat(H), b.width * CGFloat(W), b.height * CGFloat(H))
      var q: Float = -1
      if i < rated.count, let v = rated[i].faceCaptureQuality { q = v }
      var points = "null"
      if let lm = face.landmarks, let le = lm.leftPupil ?? lm.leftEye, let re = lm.rightPupil ?? lm.rightEye,
        let nose = lm.nose, let lips = lm.outerLips {
        let l = mean(le.pointsInImage(imageSize: size)), r = mean(re.pointsInImage(imageSize: size))
        let n = nose.pointsInImage(imageSize: size)
        // the nose tip is the nose outline's lowest point (image y is up here)
        let tip = n.min(by: { $0.y < $1.y }) ?? mean(n)
        let m = lips.pointsInImage(imageSize: size)
        let ml = m.min(by: { $0.x < $1.x }) ?? mean(m), mr = m.max(by: { $0.x < $1.x }) ?? mean(m)
        let eyes = l.x <= r.x ? [l, r] : [r, l]
        points = "[" + [px(eyes[0]), px(eyes[1]), px(tip), px(ml), px(mr)].joined(separator: ",") + "]"
      }
      let yaw = face.yaw?.doubleValue ?? 0, pitch = face.pitch?.doubleValue ?? 0
      out.append("{\"box\":" + box + ",\"q\":" + String(format: "%.3f", q) + ",\"yaw\":" + String(format: "%.3f", yaw) + ",\"pitch\":" + String(format: "%.3f", pitch) + ",\"pts\":" + points + "}")
    }
  } catch {
    fail("face detection failed: \(error)")
  }
  print("[" + out.joined(separator: ",") + "]")
  fflush(stdout)
}
`;
