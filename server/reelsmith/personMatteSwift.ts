// RS-1274: the Swift source of the person matte helper (rs-matte). Kept here as text so it travels inside the desktop
// app's server bundle; personMatteHelper.ts writes it to ~/.reelsmith/bin and builds it there with swiftc.
// String.raw keeps every backslash as Swift needs it; the source may not contain a backtick or a dollar-brace.
export const MATTE_SWIFT = String.raw`// RS-1274: person mattes on the Neural Engine. Raw BGRA frames of a video come in on stdin (from ffmpeg, already
// upright and SDR); for each one a grey matte (one byte a pixel, 255 = person) of the asked size goes out on stdout.
// Apple Vision's person segmentation (VNGeneratePersonSegmentationRequest, macOS 12+) through one sequence handler, so
// the matte of each frame follows the frames before it instead of flickering.
//   rs-matte --probe                                                      → {"supported":true|false}
//   rs-matte <width> <height> <matte width> <matte height> <fast|balanced|accurate>
// Built on first use by personMatteHelper.ts (swiftc -O); nothing is downloaded.
import Accelerate
import CoreVideo
import Foundation
import Vision

func fail(_ message: String) -> Never {
  FileHandle.standardError.write(("rs-matte: " + message + "\n").data(using: .utf8)!)
  exit(1)
}

let args = Array(CommandLine.arguments.dropFirst())
if args.first == "--probe" {
  if #available(macOS 12.0, *) { print("{\"supported\":true}") } else { print("{\"supported\":false}") }
  exit(0)
}
guard #available(macOS 12.0, *) else { fail("person segmentation needs macOS 12 or later") }
guard args.count >= 5, let W = Int(args[0]), let H = Int(args[1]), let OW = Int(args[2]), let OH = Int(args[3]),
  W > 0, H > 0, OW > 0, OH > 0 else {
  fail("usage: rs-matte <width> <height> <matte width> <matte height> <fast|balanced|accurate>")
}
let request = VNGeneratePersonSegmentationRequest()
request.qualityLevel = args[4] == "accurate" ? .accurate : args[4] == "fast" ? .fast : .balanced
request.outputPixelFormat = kCVPixelFormatType_OneComponent8
let sequence = VNSequenceRequestHandler()

var made: CVPixelBuffer?
let attributes = [kCVPixelBufferIOSurfacePropertiesKey as String: [String: Any]()] as CFDictionary
guard CVPixelBufferCreate(nil, W, H, kCVPixelFormatType_32BGRA, attributes, &made) == kCVReturnSuccess, let picture = made else {
  fail("no pixel buffer")
}
let frameBytes = W * H * 4
let input = FileHandle.standardInput
let output = FileHandle.standardOutput
var matte = [UInt8](repeating: 0, count: OW * OH)
var frame = Data(capacity: frameBytes)

func readFrame() -> Bool {
  frame.removeAll(keepingCapacity: true)
  while frame.count < frameBytes {
    guard let chunk = try? input.read(upToCount: frameBytes - frame.count), !chunk.isEmpty else { return false }
    frame.append(chunk)
  }
  return true
}

while readFrame() {
  CVPixelBufferLockBaseAddress(picture, [])
  guard let base = CVPixelBufferGetBaseAddress(picture) else { fail("no pixel buffer memory") }
  let stride = CVPixelBufferGetBytesPerRow(picture)
  frame.withUnsafeBytes { raw in
    for y in 0..<H { memcpy(base + y * stride, raw.baseAddress! + y * W * 4, W * 4) }
  }
  CVPixelBufferUnlockBaseAddress(picture, [])
  do { try sequence.perform([request], on: picture) } catch { fail("segmentation failed: \(error)") }
  if let mask = request.results?.first?.pixelBuffer {
    CVPixelBufferLockBaseAddress(mask, .readOnly)
    var source = vImage_Buffer(data: CVPixelBufferGetBaseAddress(mask), height: vImagePixelCount(CVPixelBufferGetHeight(mask)),
      width: vImagePixelCount(CVPixelBufferGetWidth(mask)), rowBytes: CVPixelBufferGetBytesPerRow(mask))
    let scaled = matte.withUnsafeMutableBytes { out -> vImage_Error in
      var target = vImage_Buffer(data: out.baseAddress, height: vImagePixelCount(OH), width: vImagePixelCount(OW), rowBytes: OW)
      return vImageScale_Planar8(&source, &target, nil, vImage_Flags(kvImageHighQualityResampling))
    }
    CVPixelBufferUnlockBaseAddress(mask, .readOnly)
    if scaled != kvImageNoError { fail("matte scaling failed (\(scaled))") }
  } else {
    // nobody found: an empty matte
    for i in 0..<matte.count { matte[i] = 0 }
  }
  output.write(Data(matte))
}
`;
