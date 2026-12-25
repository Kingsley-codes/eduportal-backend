import { posix } from "node:path";
import { XMLParser } from "fast-xml-parser";
import yauzl from "yauzl";
import { check, HttpError } from "../helpers/platform.js";

const limit = 2 * 1024 * 1024;
type Cell = { value: string; formula?: boolean };
type Node = Record<string, unknown>;
const repeated = new Set([
  "sheet",
  "Relationship",
  "si",
  "r",
  "row",
  "c",
  "w:tr",
  "w:tc",
  "w:p",
  "w:r",
  "w:t",
]);
const parser = new XMLParser({
  ignoreAttributes: false,
  parseTagValue: false,
  processEntities: true,
  isArray: (tag) => repeated.has(tag),
});
const nodes = (value: unknown) =>
  Array.isArray(value) ? (value as Node[]) : [];

function archive(buffer: Buffer) {
  return new Promise<Map<string, Buffer>>((resolve, reject) => {
    yauzl.fromBuffer(buffer, { lazyEntries: true }, (error, zip) => {
      if (error || !zip)
        return reject(new HttpError(400, "Choose a valid .xlsx or .docx file"));
      const parts = new Map<string, Buffer>();
      let size = 0;
      function fail() {
        zip!.close();
        reject(
          new HttpError(
            400,
            "The document is invalid or exceeds the import limits",
          ),
        );
      }
      zip.on("error", fail);
      zip.on("end", () => resolve(parts));
      zip.on("entry", (entry: yauzl.Entry) => {
        if (
          !/^(xl\/(workbook\.xml|_rels\/workbook\.xml\.rels|sharedStrings\.xml|worksheets\/[^/]+\.xml)|word\/document\.xml)$/.test(
            entry.fileName,
          )
        ) {
          zip.readEntry();
          return;
        }
        size += entry.uncompressedSize;
        if (size > limit || parts.has(entry.fileName)) return fail();
        zip.openReadStream(entry, (failure, stream) => {
          if (failure || !stream) return fail();
          const chunks: Buffer[] = [];
          stream.on("error", fail);
          stream.on("data", (chunk: Buffer) => chunks.push(chunk));
          stream.on("end", () => {
            parts.set(entry.fileName, Buffer.concat(chunks));
            zip.readEntry();
          });
        });
      });
      if (zip.entryCount > 2000) return fail();
      zip.readEntry();
    });
  });
}

function document(parts: Map<string, Buffer>, path: string): Node {
  const xml = parts.get(path)?.toString("utf8");
  check(
    xml && !/<!\s*(DOCTYPE|ENTITY)\b/i.test(xml),
    "The expected document table is missing or invalid",
  );
  return parser.parse(xml) as Node;
}

function content(value: unknown): string {
  if (typeof value === "string") return value;
  if (Array.isArray(value)) return value.map(content).join("");
  if (!value || typeof value !== "object") return "";
  return Object.entries(value)
    .filter(([key]) => ["t", "r", "w:p", "w:r", "w:t", "#text"].includes(key))
    .map(([, child]) => content(child))
    .join("");
}

export async function readScoreTable(buffer: Buffer, name: string) {
  const parts = await archive(buffer);
  let rows: Cell[][];
  if (/\.docx$/i.test(name)) {
    const body = (
      document(parts, "word/document.xml")["w:document"] as Node | undefined
    )?.["w:body"] as Node | undefined;
    const value = body?.["w:tbl"];
    const table = (Array.isArray(value) ? value[0] : value) as Node | undefined;
    rows = nodes(table?.["w:tr"]).map((row) =>
      nodes(row["w:tc"]).map((cell) => ({ value: content(cell) })),
    );
  } else {
    check(/\.xlsx$/i.test(name), "Choose an Excel .xlsx or Word .docx file");
    const workbook = document(parts, "xl/workbook.xml").workbook as
      Node | undefined;
    const first = nodes((workbook?.sheets as Node | undefined)?.sheet)[0];
    const relations = document(parts, "xl/_rels/workbook.xml.rels")
      .Relationships as Node | undefined;
    const link = nodes(relations?.Relationship).find(
      (item) => item["@_Id"] === first?.["@_r:id"],
    );
    const target = link?.["@_Target"];
    check(
      typeof target === "string" && link?.["@_TargetMode"] !== "External",
      "No readable worksheet was found",
    );
    const path = target.startsWith("/")
      ? target.slice(1)
      : posix.normalize(posix.join("xl", target));
    const table = (document(parts, path).worksheet as Node | undefined)
      ?.sheetData as Node | undefined;
    const strings = parts.has("xl/sharedStrings.xml")
      ? nodes(
          (document(parts, "xl/sharedStrings.xml").sst as Node | undefined)?.si,
        ).map(content)
      : [];
    rows = nodes(table?.row).map((row) => {
      const cells: Cell[] = [];
      for (const cell of nodes(row.c)) {
        const letters = String(cell["@_r"] ?? "").match(/^[A-Z]{1,3}/)?.[0];
        if (!letters) continue;
        const index =
          [...letters].reduce(
            (n, letter) => n * 26 + letter.charCodeAt(0) - 64,
            0,
          ) - 1;
        if (index >= 30) continue;
        const value = String(cell.v ?? "");
        cells[index] = {
          value:
            cell["@_t"] === "s"
              ? (strings[Number(value)] ?? "")
              : cell["@_t"] === "inlineStr"
                ? content(cell.is)
                : value,
          formula: Object.hasOwn(cell, "f") || cell["@_t"] === "e",
        };
      }
      return cells;
    });
  }
  rows = rows.filter((row) =>
    row.some((cell) => cell?.value.trim() || cell?.formula),
  );
  check(
    rows.length > 1 && rows.length <= 501,
    "Include a header and 1 to 500 student rows",
  );
  const header = rows[0]!.map((cell) => cell.value.trim().toLowerCase());
  const admission = header.indexOf("admission number");
  const score = header.indexOf("score");
  check(
    admission >= 0 && score >= 0,
    "Use column headings Admission Number and Score",
  );
  return rows.slice(1).map((row, index) => ({
    row: index + 2,
    admissionNumber: row[admission]?.value.trim() ?? "",
    score: row[score]?.value.trim() ?? "",
    formula: Boolean(row[admission]?.formula || row[score]?.formula),
  }));
}
