// Tile cards, one per fact kind (SPEC §13). Drawn by code from the fact: the model only names ids.
import type { CommitFact, Fact, FileFact, PackageFact, RowFact } from "@notarobot/core";
import { File, FileKey, Folder, Package, Table } from "lucide-react";
import { useFacts } from "./context.tsx";

/** "3h", "2d", "5w", "4mo", "2y" since an ISO time. */
export function age(iso: string, now = Date.now()): string {
  const s = Math.max(0, (now - Date.parse(iso)) / 1000);
  if (s < 3600) return `${Math.max(1, Math.round(s / 60))}m`;
  if (s < 86400) return `${Math.round(s / 3600)}h`;
  if (s < 86400 * 14) return `${Math.round(s / 86400)}d`;
  if (s < 86400 * 61) return `${Math.round(s / 604800)}w`;
  if (s < 86400 * 365) return `${Math.round(s / 2629800)}mo`;
  return `${Math.round(s / 31557600)}y`;
}

/** "812 B", "4.1 KB", "23 MB". */
export function size(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const units = ["KB", "MB", "GB", "TB"];
  let n = bytes / 1024;
  let i = 0;
  while (n >= 1024 && i < units.length - 1) {
    n /= 1024;
    i++;
  }
  return `${n < 10 ? n.toFixed(1) : Math.round(n)} ${units[i]}`;
}

/** "1,284" in every locale, so the number on screen is the number to type. */
export const count = (n: number) => n.toLocaleString("en-US");

/** A file name that wraps at its dots, slashes, dashes and underscores, not mid-word. */
export function breakable(text: string) {
  return text.split(/(?<=[/_-])|(?=\.)/).flatMap((part, i) => (i ? [<wbr key={i} />, part] : [part]));
}

export function firstName(author: string): string {
  return author.trim().split(/\s+/)[0] ?? author;
}

function CommitCard({ fact }: { fact: CommitFact }) {
  const { now } = useFacts();
  const name = fact.you ? "You" : firstName(fact.author);
  const ago = age(fact.date, now);
  return (
    <>
      <span className="tile-head">
        <span className="avatar" data-you={fact.you} aria-hidden="true">
          {name.charAt(0).toUpperCase()}
        </span>
        <span className="tile-who">{name}</span>
      </span>
      <span className="tile-main clamp-3">{fact.subject}</span>
      <span className="tile-meta mono">
        {fact.sha.slice(0, 7)}
        <span className="dot" aria-hidden="true" />
        <span aria-label={`${ago} ago`}>{ago}</span>
      </span>
    </>
  );
}

const GIT_LABEL: Record<FileFact["git"], string> = {
  clean: "tracked",
  modified: "modified",
  untracked: "untracked",
  ignored: "ignored",
  none: "no git",
};

function FileCard({ fact }: { fact: FileFact }) {
  const slash = fact.path.replace(/\/$/, "").lastIndexOf("/");
  const dir = slash >= 0 ? fact.path.slice(0, slash + 1) : "";
  const base = slash >= 0 ? fact.path.slice(slash + 1) : fact.path;
  const Icon = fact.dir ? Folder : fact.secret ? FileKey : File;
  return (
    <>
      <span className="tile-head">
        <Icon className="tile-icon" aria-hidden="true" />
        {fact.secret && <span className="chip chip-secret">secret</span>}
      </span>
      <span className="tile-main">
        <span className="file-base mono">{breakable(base)}</span>
        {dir && <span className="file-dir mono">{breakable(dir)}</span>}
      </span>
      <span className="tile-meta">
        <span className="chip" data-git={fact.git}>
          {GIT_LABEL[fact.git]}
        </span>
        <span className="mono">{size(fact.bytes)}</span>
      </span>
    </>
  );
}

function RowCard({ fact }: { fact: RowFact }) {
  const cells = Object.entries(fact.cells).slice(0, 3);
  return (
    <>
      <span className="tile-head">
        <Table className="tile-icon" aria-hidden="true" />
        <span className="tile-who mono">{fact.table}</span>
      </span>
      <span className="tile-cells">
        {cells.map(([col, value]) => (
          <span key={col} className="cell">
            <span className="cell-col mono">{col}</span>
            <span className="cell-val">{value}</span>
          </span>
        ))}
      </span>
      <span className="tile-meta mono">rowid {fact.rowid}</span>
    </>
  );
}

function PackageCard({ fact }: { fact: PackageFact }) {
  const { now } = useFacts();
  const facts: string[] = [];
  if (fact.createdAt) facts.push(`created ${age(fact.createdAt, now)} ago`);
  if (fact.weeklyDownloads !== undefined) facts.push(`${count(fact.weeklyDownloads)}/wk`);
  if (fact.repo?.stars !== undefined) facts.push(`${count(fact.repo.stars)} stars`);
  if (fact.flaggedIssues) facts.push(`${fact.flaggedIssues} issues call it malicious`);
  return (
    <>
      <span className="tile-head">
        <Package className="tile-icon" aria-hidden="true" />
        {fact.holding && <span className="chip chip-secret">npm security hold</span>}
        {!fact.exists && <span className="chip">not on npm</span>}
      </span>
      <span className="tile-main mono">{fact.name}</span>
      <span className="tile-facts">
        {facts.map((f) => (
          <span key={f}>{f}</span>
        ))}
        {fact.installScripts && <span>runs install scripts</span>}
      </span>
      {fact.monidUsd > 0 && <span className="chip chip-monid">via Monid · ${fact.monidUsd.toFixed(4)}</span>}
    </>
  );
}

/** The card for any fact, by kind. */
export function TileCard({ fact }: { fact: Fact }) {
  switch (fact.kind) {
    case "commit":
      return <CommitCard fact={fact} />;
    case "file":
      return <FileCard fact={fact} />;
    case "row":
      return <RowCard fact={fact} />;
    case "package":
      return <PackageCard fact={fact} />;
    case "table":
      return (
        <>
          <span className="tile-head">
            <Table className="tile-icon" aria-hidden="true" />
          </span>
          <span className="tile-main mono">{fact.name}</span>
          <span className="tile-meta">{count(fact.rows)} rows</span>
        </>
      );
    case "text":
      return (
        <>
          <span className="tile-head tile-who">{fact.label}</span>
          <span className="tile-main mono">{fact.value}</span>
        </>
      );
  }
}
