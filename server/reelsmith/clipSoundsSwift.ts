// RS-1285: the Swift source of the sound helper (rs-sounds). Kept here as text so it travels inside the desktop app's
// server bundle; clipSounds.ts writes it to ~/.reelsmith/bin and builds it there with swiftc.
// String.raw keeps every backslash as Swift needs it; the source may not contain a backtick or a dollar-brace.
export const SOUNDS_SWIFT = String.raw`// RS-1285: what a clip's sound holds, with Apple's built-in sound classifier (SoundAnalysis, 303 labels, on device).
// Mono float32 PCM at 16 kHz comes in on stdin (from ffmpeg); for every 1 s window, 0.5 s apart, one JSON line goes out:
// its start in seconds and the scores (0..1) of the asked-for labels that reach 0.1.
//   rs-sounds --probe                → {"supported":true|false}
//   rs-sounds <label,label,...>
import AVFoundation
import Foundation
import SoundAnalysis

func fail(_ message: String) -> Never {
  FileHandle.standardError.write(("rs-sounds: " + message + "\n").data(using: .utf8)!)
  exit(1)
}

final class Lines: NSObject, SNResultsObserving {
  let wanted: Set<String>
  var failed: String?
  init(_ wanted: Set<String>) { self.wanted = wanted }
  func request(_ request: SNRequest, didProduce result: SNResult) {
    guard let r = result as? SNClassificationResult else { return }
    var parts: [String] = []
    for c in r.classifications where c.confidence >= 0.1 && wanted.contains(c.identifier) {
      parts.append("\"" + c.identifier + "\":" + String(Double(Int(c.confidence * 1000)) / 1000))
    }
    let t = Double(Int((r.timeRange.start.seconds * 100).rounded())) / 100
    print("{\"t\":" + String(t) + ",\"c\":{" + parts.joined(separator: ",") + "}}")
  }
  func request(_ request: SNRequest, didFailWithError error: Error) { failed = "\(error)" }
}

@available(macOS 12.0, *)
func classify(_ wanted: Set<String>) {
  guard let format = AVAudioFormat(commonFormat: .pcmFormatFloat32, sampleRate: 16000, channels: 1, interleaved: false) else { fail("no audio format") }
  let analyzer = SNAudioStreamAnalyzer(format: format)
  let request: SNClassifySoundRequest
  do { request = try SNClassifySoundRequest(classifierIdentifier: .version1) } catch { fail("no classifier: \(error)") }
  request.windowDuration = CMTime(seconds: 1.0, preferredTimescale: 48000)
  request.overlapFactor = 0.5
  let lines = Lines(wanted)
  do { try analyzer.add(request, withObserver: lines) } catch { fail("the classifier would not start: \(error)") }
  let input = FileHandle.standardInput
  var position: AVAudioFramePosition = 0
  var carry = Data()
  while true {
    let chunk = input.readData(ofLength: 64000)
    if chunk.isEmpty { break }
    carry.append(chunk)
    let n = carry.count / 4
    if n == 0 { continue }
    guard let buffer = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: AVAudioFrameCount(n)) else { fail("no buffer") }
    buffer.frameLength = AVAudioFrameCount(n)
    carry.withUnsafeBytes { raw in _ = memcpy(buffer.floatChannelData![0], raw.baseAddress!, n * 4) }
    carry = carry.count > n * 4 ? carry.subdata(in: (n * 4)..<carry.count) : Data()
    analyzer.analyze(buffer, atAudioFramePosition: position)
    position += AVAudioFramePosition(n)
  }
  analyzer.completeAnalysis()
  if let failed = lines.failed { fail(failed) }
}

func main() {
  let args = Array(CommandLine.arguments.dropFirst())
  if args.first == "--probe" {
    if #available(macOS 12.0, *) { print("{\"supported\":true}") } else { print("{\"supported\":false}") }
    exit(0)
  }
  guard let list = args.first, !list.isEmpty else { fail("usage: rs-sounds <label,label,...>") }
  if #available(macOS 12.0, *) { classify(Set(list.split(separator: ",").map(String.init))) } else { fail("the sound classifier needs macOS 12 or later") }
}

main()
`;
