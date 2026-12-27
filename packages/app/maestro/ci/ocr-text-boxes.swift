// woowtech smart CI: reads the text on a screenshot with macOS Vision and prints every line and
// word with its box, in the image's pixels from the top-left corner, as JSON on stdout. With
// --fill-around "<words>" it also measures the filled shape drawn behind those words (a badge),
// by following its color out from the text. run-native.mjs uses it to measure the iPad History
// row without changing the app.
// Usage: xcrun swift ocr-text-boxes.swift <image.png> [--fill-around "1 pending"]
import Foundation
import ImageIO
import Vision

struct Box: Encodable {
  let x1: Double
  let y1: Double
  let x2: Double
  let y2: Double
}

struct Word: Encodable {
  let text: String
  let box: Box
}

struct Line: Encodable {
  let text: String
  let confidence: Float
  let box: Box
  let words: [Word]
}

struct Fill: Encodable {
  let text: String
  let textBox: Box
  let color: [Int]
  let background: [Int]
  let box: Box?
}

struct Output: Encodable {
  let image: String
  let width: Int
  let height: Int
  let lines: [Line]
  let fills: [Fill]
}

func fail(_ message: String) -> Never {
  FileHandle.standardError.write((message + "\n").data(using: .utf8)!)
  exit(1)
}

let arguments = Array(CommandLine.arguments.dropFirst())
var fillTexts: [String] = []
var imagePath: String?
var position = 0
while position < arguments.count {
  if arguments[position] == "--fill-around", position + 1 < arguments.count {
    fillTexts.append(arguments[position + 1])
    position += 2
  } else if imagePath == nil {
    imagePath = arguments[position]
    position += 1
  } else {
    fail("usage: ocr-text-boxes.swift <image> [--fill-around <words>]")
  }
}
guard let imagePath else { fail("usage: ocr-text-boxes.swift <image> [--fill-around <words>]") }
guard
  let source = CGImageSourceCreateWithURL(URL(fileURLWithPath: imagePath) as CFURL, nil),
  let image = CGImageSourceCreateImageAtIndex(source, 0, nil)
else { fail("cannot read image: \(imagePath)") }
let width = Double(image.width)
let height = Double(image.height)

/// Vision's normalized rectangle (origin bottom-left) in pixels from the top-left corner.
func pixels(_ rect: CGRect) -> Box {
  Box(
    x1: (rect.minX * width).rounded(),
    y1: ((1 - rect.maxY) * height).rounded(),
    x2: (rect.maxX * width).rounded(),
    y2: ((1 - rect.minY) * height).rounded()
  )
}

let request = VNRecognizeTextRequest()
request.recognitionLevel = .accurate
// Names like "native-history-7PTZED" must come through as drawn, not "corrected".
request.usesLanguageCorrection = false
request.recognitionLanguages = ["en-US"]
do {
  try VNImageRequestHandler(cgImage: image, options: [:]).perform([request])
} catch {
  fail("text recognition failed: \(error)")
}

var lines: [Line] = []
for observation in request.results ?? [] {
  guard let candidate = observation.topCandidates(1).first else { continue }
  let text = candidate.string
  var words: [Word] = []
  var index = text.startIndex
  while index < text.endIndex {
    guard let start = text[index...].firstIndex(where: { !$0.isWhitespace }) else { break }
    let end = text[start...].firstIndex(where: { $0.isWhitespace }) ?? text.endIndex
    if let rect = try? candidate.boundingBox(for: start..<end)?.boundingBox {
      words.append(Word(text: String(text[start..<end]), box: pixels(rect)))
    }
    index = end
  }
  lines.append(
    Line(
      text: text, confidence: candidate.confidence, box: pixels(observation.boundingBox),
      words: words))
}

// RGBA pixels, top row first.
let bytesPerRow = image.width * 4
var pixelData = [UInt8](repeating: 0, count: bytesPerRow * image.height)
pixelData.withUnsafeMutableBytes { buffer in
  let context = CGContext(
    data: buffer.baseAddress, width: image.width, height: image.height, bitsPerComponent: 8,
    bytesPerRow: bytesPerRow, space: CGColorSpaceCreateDeviceRGB(),
    bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue)!
  context.draw(image, in: CGRect(x: 0, y: 0, width: image.width, height: image.height))
}

func color(_ x: Int, _ y: Int) -> [Int] {
  let offset = y * bytesPerRow + x * 4
  return [Int(pixelData[offset]), Int(pixelData[offset + 1]), Int(pixelData[offset + 2])]
}

func near(_ a: [Int], _ b: [Int]) -> Bool { zip(a, b).allSatisfy { abs($0 - $1) <= 6 } }

/// The shape of one flat color behind the text: its color is sampled just left of the text, and
/// each edge is where that color ends, scanning out from the text's middle row (left, right) and
/// from every column over the text (up, down). No box when that color is the background's.
func measureFill(text: String, textBox: Box) -> Fill {
  let x1 = Int(textBox.x1), y1 = Int(textBox.y1), x2 = Int(textBox.x2), y2 = Int(textBox.y2)
  let middle = (y1 + y2) / 2
  let fill = color(max(x1 - 3, 0), middle)
  let background = color(image.width - 4, middle)
  if near(fill, background) {
    return Fill(text: text, textBox: textBox, color: fill, background: background, box: nil)
  }
  var left = max(x1 - 3, 0)
  while left > 0 && near(color(left - 1, middle), fill) { left -= 1 }
  var right = min(x2 + 2, image.width - 1)
  while right < image.width - 1 && near(color(right + 1, middle), fill) { right += 1 }
  var top = y1
  var bottom = y2
  for x in max(x1, 0)...min(x2, image.width - 1) {
    var up = y1 - 1
    while up >= 0 && near(color(x, up), fill) { up -= 1 }
    top = min(top, up + 1)
    var down = y2 + 1
    while down < image.height && near(color(x, down), fill) { down += 1 }
    bottom = max(bottom, down - 1)
  }
  return Fill(
    text: text, textBox: textBox, color: fill, background: background,
    box: Box(x1: Double(left), y1: Double(top), x2: Double(right + 1), y2: Double(bottom + 1)))
}

var fills: [Fill] = []
for wanted in fillTexts {
  let wantedWords = wanted.split(separator: " ").map(String.init)
  for line in lines where line.words.count >= wantedWords.count {
    for start in 0...(line.words.count - wantedWords.count)
    where line.words[start..<(start + wantedWords.count)].map(\.text) == wantedWords {
      let words = line.words[start..<(start + wantedWords.count)]
      let textBox = Box(
        x1: words.map(\.box.x1).min()!, y1: words.map(\.box.y1).min()!,
        x2: words.map(\.box.x2).max()!, y2: words.map(\.box.y2).max()!)
      fills.append(measureFill(text: wanted, textBox: textBox))
    }
  }
}

let encoder = JSONEncoder()
encoder.outputFormatting = [.prettyPrinted, .sortedKeys]
let data = try! encoder.encode(
  Output(image: imagePath, width: Int(width), height: Int(height), lines: lines, fills: fills))
FileHandle.standardOutput.write(data)
FileHandle.standardOutput.write("\n".data(using: .utf8)!)
