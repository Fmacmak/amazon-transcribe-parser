#!/usr/bin/env node

import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import readline from "node:readline/promises";

const HELP_TEXT = `amazon-transcribe-parser

Parse an Amazon Transcribe JSON file and output speaker-separated transcript text.

Usage:
  npx amazon-transcribe-parser --input ./transcribe-output.json [options]

Options:
  -i, --input, --source <path>   Source Amazon Transcribe JSON file path
  -s, --speaker <spk=name>       Rename a speaker ID (repeat for multiple speakers)
  -o, --output <path>            Write output to a .txt file (default: stdout)
  --list-speakers                Print detected speaker IDs and exit
  --no-interactive               Disable prompts for missing input/speaker names
  -h, --help                     Show this help message

Examples:
  npx amazon-transcribe-parser --input ./call.json
  npx amazon-transcribe-parser --input ./call.json --speaker spk_0=Agent --speaker spk_1=Customer
  npx amazon-transcribe-parser --input ./call.json --output ./transcript.txt
`;

function fmt(value) {
  const seconds = Number.parseFloat(String(value ?? 0));
  if (Number.isNaN(seconds) || seconds < 0) {
    return "00:00.0";
  }

  const minutes = Math.floor(seconds / 60)
    .toString()
    .padStart(2, "0");
  const sec = (seconds % 60).toFixed(1).padStart(4, "0");
  return `${minutes}:${sec}`;
}

function parseTranscript(data) {
  const items = data?.results?.items ?? [];
  const wordMap = new Map();

  items.forEach((item, idx) => {
    wordMap.set(idx, {
      content: item?.alternatives?.[0]?.content ?? "",
      type: item?.type ?? "pronunciation",
    });
  });

  const audioSegments = data?.results?.audio_segments ?? [];
  if (audioSegments.length === 0) {
    const speakerSegments = data?.results?.speaker_labels?.segments ?? [];
    const fallback = [];

    speakerSegments.forEach((segment) => {
      const segmentItems = segment?.items ?? [];
      const words = [];

      segmentItems.forEach((segmentItem) => {
        const match = items.find(
          (item) =>
            item?.start_time === segmentItem?.start_time &&
            item?.end_time === segmentItem?.end_time,
        );
        if (match) {
          words.push(match?.alternatives?.[0]?.content ?? "");
        }
      });

      const text = words.join(" ").trim();
      if (text.length > 0) {
        fallback.push({
          speaker: segment?.speaker_label ?? "spk_0",
          start: segment?.start_time ?? "0",
          end: segment?.end_time ?? segment?.start_time ?? "0",
          text,
        });
      }
    });

    return fallback;
  }

  return audioSegments.map((segment) => {
    const segmentItems = segment?.items ?? [];
    let text = "";

    segmentItems.forEach((idx, i) => {
      const word = wordMap.get(idx);
      if (!word) {
        return;
      }

      if (word.type === "punctuation") {
        text = text.trimEnd() + word.content;
      } else {
        text += (i === 0 ? "" : " ") + word.content;
      }
    });

    return {
      speaker: segment?.speaker_label ?? "spk_0",
      start: segment?.start_time ?? "0",
      end: segment?.end_time ?? segment?.start_time ?? "0",
      text: text.trim() || segment?.transcript?.trim() || "",
    };
  });
}

function parseSpeakerMapping(value) {
  const separatorIndex = value.indexOf("=");
  if (separatorIndex <= 0) {
    throw new Error(
      `Invalid --speaker value "${value}". Use format: spk_0=Agent`,
    );
  }

  const speakerId = value.slice(0, separatorIndex).trim();
  const speakerName = value.slice(separatorIndex + 1).trim();

  if (!speakerId) {
    throw new Error(`Invalid --speaker value "${value}". Missing speaker ID.`);
  }

  return [speakerId, speakerName];
}

function parseArgs(argv) {
  const args = {
    inputFile: "",
    outputFile: "",
    listSpeakers: false,
    interactive: true,
    speakerNames: {},
    help: false,
  };

  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];

    if (token === "--help" || token === "-h") {
      args.help = true;
      continue;
    }

    if (token === "--no-interactive") {
      args.interactive = false;
      continue;
    }

    if (token === "--list-speakers") {
      args.listSpeakers = true;
      continue;
    }

    if (token === "--input" || token === "--source" || token === "-i") {
      i += 1;
      args.inputFile = argv[i] ?? "";
      continue;
    }

    if (
      token.startsWith("--input=") ||
      token.startsWith("--source=") ||
      token.startsWith("-i=")
    ) {
      args.inputFile = token.split("=", 2)[1] ?? "";
      continue;
    }

    if (token === "--output" || token === "-o") {
      i += 1;
      args.outputFile = argv[i] ?? "";
      continue;
    }

    if (token.startsWith("--output=") || token.startsWith("-o=")) {
      args.outputFile = token.split("=", 2)[1] ?? "";
      continue;
    }

    if (token === "--speaker" || token === "-s") {
      i += 1;
      const mapping = argv[i] ?? "";
      const [speakerId, speakerName] = parseSpeakerMapping(mapping);
      args.speakerNames[speakerId] = speakerName;
      continue;
    }

    if (token.startsWith("--speaker=") || token.startsWith("-s=")) {
      const mapping = token.split("=", 2)[1] ?? "";
      const [speakerId, speakerName] = parseSpeakerMapping(mapping);
      args.speakerNames[speakerId] = speakerName;
      continue;
    }

    throw new Error(`Unknown argument: ${token}`);
  }

  return args;
}

function renderTranscript(segments, speakerNames) {
  return segments
    .map((segment) => {
      const speakerLabel = speakerNames[segment.speaker]?.trim() || segment.speaker;
      return `[${fmt(segment.start)} -> ${fmt(segment.end)}] ${speakerLabel}:\n${segment.text}`;
    })
    .join("\n\n");
}

async function promptForInputFile() {
  if (!process.stdin.isTTY || !process.stdout.isTTY) {
    throw new Error(
      "Missing --input. Provide a source file path with --input when not in interactive mode.",
    );
  }

  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout,
  });
  const answer = (await rl.question("Path to Amazon Transcribe JSON file: ")).trim();
  rl.close();
  return answer;
}

async function promptForSpeakerNames(speakers, existingNames) {
  const result = { ...existingNames };
  if (!process.stdin.isTTY || !process.stdout.isTTY) {
    return result;
  }

  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout,
  });

  for (const speaker of speakers) {
    if ((result[speaker] ?? "").trim()) {
      continue;
    }
    const answer = await rl.question(
      `Display name for ${speaker} (press Enter to keep "${speaker}"): `,
    );
    const trimmed = answer.trim();
    if (trimmed) {
      result[speaker] = trimmed;
    }
  }

  rl.close();
  return result;
}

async function main() {
  try {
    const args = parseArgs(process.argv.slice(2));
    if (args.help) {
      process.stdout.write(`${HELP_TEXT}\n`);
      return;
    }

    let inputFile = args.inputFile.trim();
    if (!inputFile && args.interactive) {
      inputFile = (await promptForInputFile()).trim();
    }

    if (!inputFile) {
      throw new Error("Missing required --input <path> argument.");
    }

    const resolvedInputPath = path.resolve(process.cwd(), inputFile);
    if (!fs.existsSync(resolvedInputPath)) {
      throw new Error(`Input file not found: ${resolvedInputPath}`);
    }

    const rawJson = fs.readFileSync(resolvedInputPath, "utf8");
    const payload = JSON.parse(rawJson);
    const segments = parseTranscript(payload);

    if (segments.length === 0) {
      throw new Error(
        "No speaker segments found in transcript JSON (results.audio_segments or results.speaker_labels.segments).",
      );
    }

    const speakers = [...new Set(segments.map((segment) => segment.speaker))].sort();

    if (args.listSpeakers) {
      process.stdout.write(`${speakers.join("\n")}\n`);
      return;
    }

    const speakerNames = args.interactive
      ? await promptForSpeakerNames(speakers, args.speakerNames)
      : args.speakerNames;

    const outputText = renderTranscript(segments, speakerNames);
    if (!args.outputFile) {
      process.stdout.write(`${outputText}\n`);
      return;
    }

    const resolvedOutputPath = path.resolve(process.cwd(), args.outputFile);
    fs.writeFileSync(resolvedOutputPath, outputText, "utf8");
    process.stderr.write(`Saved transcript to ${resolvedOutputPath}\n`);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    process.stderr.write(`Error: ${message}\n\n${HELP_TEXT}\n`);
    process.exitCode = 1;
  }
}

void main();
