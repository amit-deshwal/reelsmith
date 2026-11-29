// RS-1292: the Swift source of the Apple decode check helper (rs-avcheck). Kept here as text so it travels inside the
// desktop app's server bundle; appleDecode.ts writes it to ~/.reelsmith/bin and builds it there with swiftc.
// String.raw keeps every backslash as Swift needs it; the source may not contain a backtick or a dollar-brace.
export const AVCHECK_SWIFT = String.raw`// RS-1292: decode a delivered file end to end the way Apple's player does (AVFoundation reads the MP4, VideoToolbox
// decodes the picture from the parameter sets in the sample description, as QuickTime and the iPhone's Photos do; ffmpeg
// reads the in-band ones instead, so a file can pass ffmpeg and freeze here). Every video frame is decoded and the audio
// read to PCM. The report: frames decoded, presentation-time gaps and steps backwards, audio seconds, the slowest frame
// after the first, and AVFoundation's own error with where it stopped.
//   rs-avcheck --probe        -> {"supported":true}
//   rs-avcheck <file> <fps>   -> one line of JSON
// Built on first use by appleDecode.ts (swiftc -O); nothing is downloaded. Kept in functions, not top-level state
// (a -O build crashed on top-level state in rs-retime).
import AVFoundation
import CoreMedia
import Foundation

struct Report {
  var playable = false
  var decodable = false
  var frames = 0
  var firstPts = -1.0
  var lastPts = -1.0
  var gaps: [(Double, Int)] = []
  var backwards = 0
  var audioSeconds = 0.0
  var error = ""
  var slowest = 0.0
  var slowAt = -1.0
}

func esc(_ s: String) -> String {
  var o = ""
  for c in s.unicodeScalars {
    switch c {
    case "\"": o += "\\\""
    case "\\": o += "\\\\"
    case "\n": o += " "
    default: if c.value < 32 { o += " " } else { o.unicodeScalars.append(c) }
    }
  }
  return o
}

func check(_ path: String, _ fps: Double) -> Report {
  var r = Report()
  let asset = AVURLAsset(url: URL(fileURLWithPath: path), options: [AVURLAssetPreferPreciseDurationAndTimingKey: true])
  r.playable = asset.isPlayable
  let videos = asset.tracks(withMediaType: .video)
  guard let video = videos.first else { r.error = "no video track AVFoundation can read"; return r }
  r.decodable = video.isDecodable
  let reader: AVAssetReader
  do { reader = try AVAssetReader(asset: asset) } catch { r.error = "AVAssetReader: " + error.localizedDescription; return r }
  let out = AVAssetReaderTrackOutput(track: video, outputSettings: [kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_420YpCbCr8BiPlanarVideoRange])
  out.alwaysCopiesSampleData = false
  guard reader.canAdd(out) else { r.error = "cannot decode the video track"; return r }
  reader.add(out)
  var aout: AVAssetReaderTrackOutput? = nil
  if let audio = asset.tracks(withMediaType: .audio).first {
    let a = AVAssetReaderTrackOutput(track: audio, outputSettings: [AVFormatIDKey: kAudioFormatLinearPCM])
    a.alwaysCopiesSampleData = false
    if reader.canAdd(a) { reader.add(a); aout = a }
  }
  guard reader.startReading() else { r.error = "start: " + (reader.error?.localizedDescription ?? "unknown"); return r }
  let step = 1.0 / fps
  var prev = -1.0
  var videoDone = false
  var audioDone = aout == nil
  while !videoDone || !audioDone {
    if !videoDone {
      let t0 = Date()
      if let s = out.copyNextSampleBuffer() {
        let took = Date().timeIntervalSince(t0)
        if CMSampleBufferGetImageBuffer(s) != nil {
          let pts = CMSampleBufferGetPresentationTimeStamp(s).seconds
          if r.frames > 0 && took > r.slowest { r.slowest = took; r.slowAt = pts }
          if r.frames == 0 { r.firstPts = pts }
          if prev >= 0 {
            let d = pts - prev
            if d <= 0 { r.backwards += 1 }
            else if d > step * 1.5 { r.gaps.append((prev, Int((d / step).rounded()) - 1)) }
          }
          prev = pts
          r.lastPts = pts
          r.frames += 1
        }
      } else { videoDone = true }
    }
    if !audioDone, let a = aout {
      if let s = a.copyNextSampleBuffer() {
        r.audioSeconds += CMSampleBufferGetDuration(s).seconds
      } else { audioDone = true }
    }
  }
  if reader.status == .failed { r.error = reader.error.map { ($0 as NSError).localizedDescription + " (" + String(($0 as NSError).code) + ")" } ?? "decode failed" }
  return r
}

func main() {
  let args = Array(CommandLine.arguments.dropFirst())
  if args.first == "--probe" { print("{\"supported\":true}"); return }
  guard args.count >= 2, let fps = Double(args[1]), fps > 0 else {
    FileHandle.standardError.write("usage: rs-avcheck <file> <fps>\n".data(using: .utf8)!)
    exit(2)
  }
  let r = check(args[0], fps)
  let gaps = r.gaps.prefix(50).map { "[" + String(format: "%.3f", $0.0) + "," + String($0.1) + "]" }.joined(separator: ",")
  print("{\"playable\":" + String(r.playable) + ",\"decodable\":" + String(r.decodable) + ",\"frames\":" + String(r.frames)
    + ",\"firstPts\":" + String(format: "%.4f", r.firstPts) + ",\"lastPts\":" + String(format: "%.4f", r.lastPts)
    + ",\"gaps\":[" + gaps + "],\"backwards\":" + String(r.backwards) + ",\"audioSeconds\":" + String(format: "%.3f", r.audioSeconds)
    + ",\"slowestSec\":" + String(format: "%.3f", r.slowest) + ",\"slowAt\":" + String(format: "%.3f", r.slowAt)
    + ",\"error\":\"" + esc(r.error) + "\"}")
}

main()
`;
