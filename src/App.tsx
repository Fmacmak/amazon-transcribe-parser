import { useMemo, useState } from "react";

const COLORS = [
  "bg-blue-100 border-blue-400 text-blue-900",
  "bg-green-100 border-green-400 text-green-900",
  "bg-purple-100 border-purple-400 text-purple-900",
  "bg-orange-100 border-orange-400 text-orange-900",
  "bg-pink-100 border-pink-400 text-pink-900",
  "bg-teal-100 border-teal-400 text-teal-900",
  "bg-yellow-100 border-yellow-400 text-yellow-900",
  "bg-red-100 border-red-400 text-red-900",
  "bg-indigo-100 border-indigo-400 text-indigo-900",
  "bg-cyan-100 border-cyan-400 text-cyan-900",
] as const;

const BADGE_COLORS = [
  "bg-blue-500",
  "bg-green-500",
  "bg-purple-500",
  "bg-orange-500",
  "bg-pink-500",
  "bg-teal-500",
  "bg-yellow-500",
  "bg-red-500",
  "bg-indigo-500",
  "bg-cyan-500",
] as const;

type ItemType = "pronunciation" | "punctuation" | string;

interface TranscriptItem {
  alternatives?: Array<{
    content?: string;
  }>;
  type?: ItemType;
  start_time?: string;
  end_time?: string;
}

interface AudioSegment {
  speaker_label?: string;
  start_time?: string;
  end_time?: string;
  transcript?: string;
  items?: number[];
}

interface SpeakerLabelItem {
  start_time?: string;
  end_time?: string;
}

interface SpeakerLabelSegment {
  speaker_label?: string;
  start_time?: string;
  end_time?: string;
  items?: SpeakerLabelItem[];
}

interface TranscribePayload {
  results?: {
    items?: TranscriptItem[];
    audio_segments?: AudioSegment[];
    speaker_labels?: {
      segments?: SpeakerLabelSegment[];
    };
  };
}

interface ParsedSegment {
  speaker: string;
  start: string;
  end: string;
  text: string;
}

function fmt(value: string | number | undefined): string {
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

function parseTranscript(json: string | TranscribePayload): ParsedSegment[] {
  const data: TranscribePayload =
    typeof json === "string" ? (JSON.parse(json) as TranscribePayload) : json;
  const items = data.results?.items ?? [];

  const wordMap = new Map<
    number,
    {
      content: string;
      type: ItemType;
      startTime?: string;
      endTime?: string;
    }
  >();

  items.forEach((item, idx) => {
    wordMap.set(idx, {
      content: item.alternatives?.[0]?.content ?? "",
      type: item.type ?? "pronunciation",
      startTime: item.start_time,
      endTime: item.end_time,
    });
  });

  const segments = data.results?.audio_segments ?? [];

  if (segments.length === 0) {
    const speakerSegments = data.results?.speaker_labels?.segments ?? [];
    const fallbackSegments: ParsedSegment[] = [];

    speakerSegments.forEach((segment) => {
      const segmentItems = segment.items ?? [];
      const words: string[] = [];

      segmentItems.forEach((segmentItem) => {
        const match = items.find(
          (item) =>
            item.start_time === segmentItem.start_time &&
            item.end_time === segmentItem.end_time,
        );

        if (match) {
          words.push(match.alternatives?.[0]?.content ?? "");
        }
      });

      const text = words.join(" ").trim();
      if (text.length > 0) {
        fallbackSegments.push({
          speaker: segment.speaker_label ?? "spk_0",
          start: segment.start_time ?? "0",
          end: segment.end_time ?? segment.start_time ?? "0",
          text,
        });
      }
    });

    return fallbackSegments;
  }

  return segments.map((segment) => {
    const segmentItems = segment.items ?? [];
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
      speaker: segment.speaker_label ?? "spk_0",
      start: segment.start_time ?? "0",
      end: segment.end_time ?? segment.start_time ?? "0",
      text: text.trim() || segment.transcript?.trim() || "",
    };
  });
}

export default function App() {
  const [raw, setRaw] = useState("");
  const [segments, setSegments] = useState<ParsedSegment[] | null>(null);
  const [speakerNames, setSpeakerNames] = useState<Record<string, string>>({});
  const [error, setError] = useState("");
  const [copied, setCopied] = useState(false);

  const allSpeakers = useMemo(
    () => (segments ? [...new Set(segments.map((segment) => segment.speaker))].sort() : []),
    [segments],
  );

  const speakerIndex = (speaker: string): number =>
    Math.max(0, allSpeakers.indexOf(speaker));

  const handleParse = (): void => {
    setError("");

    try {
      const parsed = parseTranscript(raw);
      setSegments(parsed);

      const names: Record<string, string> = {};
      [...new Set(parsed.map((segment) => segment.speaker))].forEach((speaker) => {
        names[speaker] = "";
      });

      setSpeakerNames(names);
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err);
      setError(`Invalid JSON or unexpected format: ${message}`);
    }
  };

  const label = (speaker: string): string => {
    const value = speakerNames[speaker];
    return value?.trim() ? value : speaker;
  };

  const exportText = (): string => {
    if (!segments) {
      return "";
    }

    return segments
      .map(
        (segment) =>
          `[${fmt(segment.start)} -> ${fmt(segment.end)}] ${label(segment.speaker)}:\n${segment.text}`,
      )
      .join("\n\n");
  };

  const copyAll = async (): Promise<void> => {
    try {
      await navigator.clipboard.writeText(exportText());
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      setError("Clipboard copy failed. Please copy manually.");
    }
  };

  const downloadTxt = (): void => {
    const blob = new Blob([exportText()], { type: "text/plain" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = "transcript.txt";
    anchor.click();
    anchor.remove();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="min-h-screen bg-gray-50 p-4 font-sans">
      <div className="mx-auto max-w-4xl">
        <h1 className="mb-1 text-2xl font-bold text-gray-800">
          Amazon Transcribe Speaker Separator
        </h1>
        <p className="mb-4 text-sm text-gray-500">
          Paste your Amazon Transcribe JSON to split the transcript by speaker.
        </p>

        {!segments ? (
          <div className="rounded-xl bg-white p-4 shadow">
            <textarea
              className="h-64 w-full resize-none rounded-lg border border-gray-300 p-3 font-mono text-sm focus:ring-2 focus:ring-blue-400 focus:outline-none"
              placeholder="Paste your Amazon Transcribe JSON here..."
              value={raw}
              onChange={(event) => setRaw(event.target.value)}
            />
            {error ? <p className="mt-2 text-sm text-red-500">{error}</p> : null}
            <button
              onClick={handleParse}
              disabled={!raw.trim()}
              className="mt-3 rounded-lg bg-blue-600 px-6 py-2 font-medium text-white transition hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-40"
            >
              Parse Transcript
            </button>
          </div>
        ) : (
          <>
            <div className="mb-4 rounded-xl bg-white p-4 shadow">
              <h2 className="mb-3 font-semibold text-gray-700">
                Rename Speakers (optional)
              </h2>
              <div className="flex flex-wrap gap-3">
                {allSpeakers.map((speaker) => (
                  <div key={speaker} className="flex items-center gap-2">
                    <span
                      className={`rounded-full px-2 py-1 text-xs font-bold text-white ${
                        BADGE_COLORS[speakerIndex(speaker) % BADGE_COLORS.length]
                      }`}
                    >
                      {speaker}
                    </span>
                    <input
                      className="w-32 rounded border border-gray-300 px-2 py-1 text-sm focus:ring-1 focus:ring-blue-400 focus:outline-none"
                      placeholder="Name..."
                      value={speakerNames[speaker] ?? ""}
                      onChange={(event) =>
                        setSpeakerNames((prev) => ({
                          ...prev,
                          [speaker]: event.target.value,
                        }))
                      }
                    />
                  </div>
                ))}
              </div>
            </div>

            <div className="mb-4 flex flex-wrap gap-2">
              <button
                onClick={() => {
                  setSegments(null);
                  setSpeakerNames({});
                  setRaw("");
                  setError("");
                }}
                className="rounded-lg bg-gray-200 px-4 py-2 text-sm text-gray-700 transition hover:bg-gray-300"
              >
                {"<- New JSON"}
              </button>
              <button
                onClick={() => {
                  void copyAll();
                }}
                className="rounded-lg bg-blue-600 px-4 py-2 text-sm text-white transition hover:bg-blue-700"
              >
                {copied ? "Copied!" : "Copy All"}
              </button>
              <button
                onClick={downloadTxt}
                className="rounded-lg bg-green-600 px-4 py-2 text-sm text-white transition hover:bg-green-700"
              >
                Download .txt
              </button>
              <span className="self-center text-sm text-gray-400">
                {segments.length} segments - {allSpeakers.length} speakers
              </span>
            </div>

            <div className="space-y-2">
              {segments.map((segment, index) => {
                const colorIndex = speakerIndex(segment.speaker) % COLORS.length;

                return (
                  <div
                    key={`${segment.speaker}-${segment.start}-${index}`}
                    className={`rounded-r-xl border-l-4 px-4 py-3 ${COLORS[colorIndex]}`}
                  >
                    <div className="mb-1 flex items-center gap-3">
                      <span
                        className={`rounded-full px-2 py-0.5 text-xs font-bold text-white ${BADGE_COLORS[colorIndex]}`}
                      >
                        {label(segment.speaker)}
                      </span>
                      <span className="font-mono text-xs opacity-60">
                        {fmt(segment.start)} - {fmt(segment.end)}
                      </span>
                    </div>
                    <p className="text-sm leading-relaxed">{segment.text}</p>
                  </div>
                );
              })}
            </div>
          </>
        )}
      </div>
    </div>
  );
}
