"use client";

import React from "react";

function cleanLatexTokens(input: string): string {
  return input
    .replace(/\$\\ge\$/g, "≥")
    .replace(/\$\\le\$/g, "≤")
    .replace(/\$\\rightarrow\$/g, "→")
    .replace(/\$\\approx\$/g, "≈")
    .replace(/\\ge\b/g, "≥")
    .replace(/\\le\b/g, "≤")
    .replace(/\\rightarrow\b/g, "→");
}

function renderInline(raw: string): React.ReactNode[] {
  const text = cleanLatexTokens(raw);
  const tokens = text.split(/(\*\*[^*]+\*\*|\*[^*\n]+\*|`[^`]+`)/g);
  return tokens.map((part, idx) => {
    if (part.startsWith("**") && part.endsWith("**") && part.length > 4) {
      return (
        <strong
          key={idx}
          className="font-semibold"
          style={{ color: "var(--text-primary)" }}
        >
          {part.slice(2, -2)}
        </strong>
      );
    }
    if (part.startsWith("*") && part.endsWith("*") && part.length > 2) {
      return (
        <em
          key={idx}
          className="italic font-medium"
          style={{ color: "var(--text-primary)" }}
        >
          {part.slice(1, -1)}
        </em>
      );
    }
    if (part.startsWith("`") && part.endsWith("`") && part.length > 2) {
      return (
        <code
          key={idx}
          className="rounded px-1.5 py-0.5 font-mono-num text-[11px]"
          style={{
            backgroundColor: "var(--bg-subcard)",
            color: "var(--accent-teal)",
            border: "1px solid var(--border-card)",
          }}
        >
          {part.slice(1, -1)}
        </code>
      );
    }
    return <React.Fragment key={idx}>{part}</React.Fragment>;
  });
}

export function FormattedAgentText({ text }: { text: string }) {
  const lines = text.replace(/\r\n/g, "\n").split("\n");

  return (
    <div
      className="space-y-1.5 text-[13px] leading-relaxed"
      style={{ color: "var(--text-secondary)" }}
    >
      {lines.map((rawLine, idx) => {
        const line = rawLine.trim();
        if (!line) {
          return <div key={idx} className="h-1" />;
        }

        if (/^[-*_]{3,}$/.test(line)) {
          return (
            <hr
              key={idx}
              className="my-2 border-t"
              style={{ borderColor: "var(--border-card)" }}
            />
          );
        }

        if (line.startsWith("### ")) {
          return (
            <h4
              key={idx}
              className="pt-1.5 font-editorial text-[15px] font-bold"
              style={{ color: "var(--text-primary)" }}
            >
              {renderInline(line.slice(4))}
            </h4>
          );
        }

        if (line.startsWith("## ") || line.startsWith("# ")) {
          const content = line.replace(/^#{1,2}\s+/, "");
          return (
            <h3
              key={idx}
              className="pt-1.5 font-editorial text-base font-bold"
              style={{ color: "var(--text-primary)" }}
            >
              {renderInline(content)}
            </h3>
          );
        }

        const bulletMatch = line.match(/^[-*•]\s+(.*)$/);
        if (bulletMatch) {
          return (
            <div key={idx} className="flex items-start gap-2 pl-1">
              <span
                className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full"
                style={{ backgroundColor: "var(--accent-teal)" }}
              />
              <span>{renderInline(bulletMatch[1])}</span>
            </div>
          );
        }

        const numberedMatch = line.match(/^(\d+\.)\s+(.*)$/);
        if (numberedMatch) {
          return (
            <div key={idx} className="flex items-start gap-2 pl-1">
              <span
                className="font-mono-num text-[11px] font-bold"
                style={{ color: "var(--accent-teal)" }}
              >
                {numberedMatch[1]}
              </span>
              <span>{renderInline(numberedMatch[2])}</span>
            </div>
          );
        }

        return <p key={idx}>{renderInline(line)}</p>;
      })}
    </div>
  );
}
