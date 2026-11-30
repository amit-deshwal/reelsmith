// RS-1286: the Swift source of the text helper (rs-text). Kept here as text so it travels inside the desktop app's
// server bundle; footageFlaws.ts writes it to ~/.reelsmith/bin and builds it there with swiftc.
// String.raw keeps every backslash as Swift needs it; the source may not contain a backtick or a dollar-brace.
export const TEXT_SWIFT = String.raw`// RS-1286: text burned into a video's picture (a forwarded clip's watermark, a screen recording), with Apple Vision's
// on-device text recogniser. Raw BGRA frames come in on stdin (from ffmpeg, already upright and SDR); for each frame one
// JSON line goes out on stdout: the lines of text found, each with its string, confidence and box (0..1 of the frame,
// top-left origin).
//   rs-text --probe                 → {"supported":true|false}
//   rs-text <width> <height>
import CoreVideo
import Foundation
import Vision

func fail(_ message: String) -> Never {
  FileHandle.standardError.write(("rs-text: " + message + "\n").data(using: .utf8)!)
  exit(1)
}

let args = Array(CommandLine.arguments.dropFirst())
if args.first == "--probe" {
  if #available(macOS 12.0, *) { print("{\"supported\":true}") } else { print("{\"supported\":false}") }
  exit(0)
}
guard #available(macOS 12.0, *) else { fail("reading text needs macOS 12 or later") }
guard args.count >= 2, let W = Int(args[0]), let H = Int(args[1]), W > 0, H > 0 else { fail("usage: rs-text <width> <height>") }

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

func quoted(_ s: String) -> String {
  var out = "\""
  for u in s.unicodeScalars {
    switch u {
    case "\"": out += "\\\""
    case "\\": out += "\\\\"
    default:
      if u.value < 0x20 { out += " " } else { out.unicodeScalars.append(u) }
    }
  }
  return out + "\""
}

while readFrame() {
  CVPixelBufferLockBaseAddress(picture, [])
  guard let base = CVPixelBufferGetBaseAddress(picture) else { fail("no pixel buffer memory") }
  let stride = CVPixelBufferGetBytesPerRow(picture)
  frame.withUnsafeBytes { raw in
    for y in 0..<H { memcpy(base + y * stride, raw.baseAddress! + y * W * 4, W * 4) }
  }
  CVPixelBufferUnlockBaseAddress(picture, [])
  let request = VNRecognizeTextRequest()
  request.recognitionLevel = .accurate
  request.usesLanguageCorrection = false
  request.minimumTextHeight = 0.012
  let handler = VNImageRequestHandler(cvPixelBuffer: picture, options: [:])
  var out: [String] = []
  do {
    try handler.perform([request])
    for line in request.results ?? [] {
      guard let best = line.topCandidates(1).first else { continue }
      let b = line.boundingBox
      out.append("{\"s\":" + quoted(best.string) + ",\"c\":" + String(format: "%.2f", best.confidence)
        + ",\"box\":" + String(format: "[%.4f,%.4f,%.4f,%.4f]", b.minX, 1 - b.maxY, b.width, b.height) + "}")
    }
  } catch {
    fail("text recognition failed: \(error)")
  }
  print("[" + out.joined(separator: ",") + "]")
  fflush(stdout)
}
`;
