// RS-1290: the Swift source of the point tracker (rs-track). Kept here as text so it travels inside the desktop app's
// server bundle; pointTrackHelper.ts writes it to ~/.reelsmith/bin and builds it there with swiftc.
// String.raw keeps every backslash as Swift needs it; the source may not contain a backtick or a dollar-brace.
export const TRACK_SWIFT = String.raw`// RS-1290: follow one thing through a run of frames with Apple Vision's object tracker. Raw BGRA frames come in on
// stdin (from ffmpeg, already upright and SDR); the first frame is the one the box was chosen on. For each frame one
// JSON line goes out: the thing's box (pixels, top-left origin) and Vision's confidence (0..1). A frame the tracker
// gives up on prints {"lost":true} and every frame after it too.
//   rs-track --probe                         → {"supported":true|false}
//   rs-track <width> <height> <x> <y> <w> <h>
import CoreVideo
import Foundation
import Vision

func fail(_ message: String) -> Never {
  FileHandle.standardError.write(("rs-track: " + message + "\n").data(using: .utf8)!)
  exit(1)
}

let args = Array(CommandLine.arguments.dropFirst())
if args.first == "--probe" {
  if #available(macOS 11.0, *) { print("{\"supported\":true}") } else { print("{\"supported\":false}") }
  exit(0)
}
guard #available(macOS 11.0, *) else { fail("tracking needs macOS 11 or later") }
guard args.count >= 6, let W = Int(args[0]), let H = Int(args[1]), W > 0, H > 0,
  let bx = Double(args[2]), let by = Double(args[3]), let bw = Double(args[4]), let bh = Double(args[5]), bw > 1, bh > 1 else {
  fail("usage: rs-track <width> <height> <x> <y> <w> <h>")
}

var made: CVPixelBuffer?
let attributes = [kCVPixelBufferIOSurfacePropertiesKey as String: [String: Any]()] as CFDictionary
guard CVPixelBufferCreate(nil, W, H, kCVPixelFormatType_32BGRA, attributes, &made) == kCVReturnSuccess, let picture = made else {
  fail("no pixel buffer")
}
let frameBytes = W * H * 4
let input = FileHandle.standardInput
var frame = Data(capacity: frameBytes)

func readFrame() -> Bool {
  frame.removeAll(keepingCapacity: true)
  while frame.count < frameBytes {
    guard let chunk = try? input.read(upToCount: frameBytes - frame.count), !chunk.isEmpty else { return false }
    frame.append(chunk)
  }
  return true
}

func clamp01(_ v: Double) -> Double { max(0, min(1, v)) }
// Vision's boxes are normalized with the origin at the bottom left
let x0 = clamp01(bx / Double(W)), y0 = clamp01(by / Double(H))
let start = CGRect(x: x0, y: clamp01(1 - y0 - bh / Double(H)), width: min(bw / Double(W), 1 - x0), height: min(bh / Double(H), 1 - y0))
var last = VNDetectedObjectObservation(boundingBox: start)
let sequence = VNSequenceRequestHandler()
var first = true
var lost = false

func line(_ b: CGRect, _ c: Float) -> String {
  String(format: "{\"box\":[%.1f,%.1f,%.1f,%.1f],\"c\":%.3f}", b.minX * CGFloat(W), (1 - b.maxY) * CGFloat(H), b.width * CGFloat(W), b.height * CGFloat(H), c)
}

while readFrame() {
  if lost { print("{\"lost\":true}"); fflush(stdout); continue }
  CVPixelBufferLockBaseAddress(picture, [])
  guard let base = CVPixelBufferGetBaseAddress(picture) else { fail("no pixel buffer memory") }
  let stride = CVPixelBufferGetBytesPerRow(picture)
  frame.withUnsafeBytes { raw in
    for y in 0..<H { memcpy(base + y * stride, raw.baseAddress! + y * W * 4, W * 4) }
  }
  CVPixelBufferUnlockBaseAddress(picture, [])
  let request = VNTrackObjectRequest(detectedObjectObservation: last)
  request.trackingLevel = .accurate
  do {
    try sequence.perform([request], on: picture)
    if let next = request.results?.first as? VNDetectedObjectObservation {
      last = next
      // the chosen frame starts the tracker on the box as given
      if first { first = false; print(line(start, 1)) } else { print(line(next.boundingBox, next.confidence)) }
    } else {
      lost = true
      print("{\"lost\":true}")
    }
  } catch {
    lost = true
    print("{\"lost\":true}")
  }
  fflush(stdout)
}
`;
