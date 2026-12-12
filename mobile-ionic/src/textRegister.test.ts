import fs from "node:fs";
import path from "node:path";
import ts from "typescript";
import { beforeAll, describe, expect, it } from "vitest";

/**
 * Registre des textes de l'application (#214) : elle tutoie le joueur. Seuls les pages
 * légales (`public/*.html`), les e-mails RGPD de l'API et le panneau d'administration
 * le vouvoient.
 *
 * Le test lit chaque source de `src` (hors tests) avec le compilateur TypeScript et ne
 * contrôle que les chaînes et le texte JSX, sans les commentaires ni les identifiants.
 */
const SOURCE_ROOT = __dirname;

/**
 * Phrases où « vous » et « votre » désignent le joueur et un autre joueur ensemble
 * (pluriel réciproque), jamais le joueur seul.
 */
const RECIPROCAL_PHRASES = [
  "Il faut vous suivre mutuellement pour discuter.",
  "Il faut vous suivre mutuellement pour ajouter ce joueur.",
  "Vous vous suivez",
  "Vous devenez amis quand vous vous suivez mutuellement.",
  "(vous vous suivez mutuellement)",
  "Vous ne vous suivrez plus.",
  "ne vous remet pas en amis.",
  "pour organiser votre prochaine sortie.",
];

/** Mots en « -ez » qui ne sont pas des impératifs au vouvoiement. */
const NOT_IMPERATIVE = new Set(["chez", "assez"]);

const FORMAL_PRONOUN = /(?<!\p{L})(?:vous|votre|vos)(?!\p{L})/giu;
const EZ_WORD = /(?<!\p{L})\p{L}{2,}ez(?!\p{L})/giu;

function sourceFiles(directory: string): string[] {
  return fs.readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const fullPath = path.join(directory, entry.name);
    if (entry.isDirectory()) return sourceFiles(fullPath);

    const isSource =
      /\.tsx?$/.test(entry.name) &&
      !/\.test\.tsx?$|\.d\.ts$|^setupTests\.ts$/.test(entry.name);
    return isSource ? [fullPath] : [];
  });
}

/** Chaînes, morceaux de gabarits et texte JSX d'un fichier, espaces regroupés. */
function visibleTexts(filePath: string): string[] {
  const source = ts.createSourceFile(
    filePath,
    fs.readFileSync(filePath, "utf8"),
    ts.ScriptTarget.Latest,
    false,
    filePath.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
  );
  const texts: string[] = [];

  const visit = (node: ts.Node): void => {
    if (
      ts.isStringLiteralLike(node) ||
      ts.isTemplateHead(node) ||
      ts.isTemplateMiddle(node) ||
      ts.isTemplateTail(node) ||
      ts.isJsxText(node)
    ) {
      texts.push(node.text.replace(/\s+/g, " "));
    }
    ts.forEachChild(node, visit);
  };

  visit(source);
  return texts;
}

/**
 * Mots qui vouvoient le joueur dans un texte. Les pluriels réciproques sont retirés avant
 * la recherche et notés dans `allowedSeen`.
 */
function formalAddress(
  text: string,
  allowedSeen = new Set<string>(),
): string[] {
  let rest = text;
  for (const phrase of RECIPROCAL_PHRASES) {
    if (!rest.includes(phrase)) continue;
    allowedSeen.add(phrase);
    rest = rest.split(phrase).join(" ");
  }

  const pronouns = [...rest.matchAll(FORMAL_PRONOUN)].map((match) => match[0]);
  const imperatives = [...rest.matchAll(EZ_WORD)]
    .map((match) => match[0])
    .filter((word) => !NOT_IMPERATIVE.has(word.toLowerCase()));
  return [...pronouns, ...imperatives];
}

function scanSources() {
  const allowedSeen = new Set<string>();
  const offenders: string[] = [];

  for (const filePath of sourceFiles(SOURCE_ROOT)) {
    const relativePath = path
      .relative(SOURCE_ROOT, filePath)
      .replace(/\\/g, "/");
    for (const text of visibleTexts(filePath)) {
      const words = formalAddress(text, allowedSeen);
      if (words.length > 0)
        offenders.push(`${relativePath} : « ${text.trim()} »`);
    }
  }

  return { allowedSeen, offenders };
}

describe("registre des textes (#214)", () => {
  let scan: ReturnType<typeof scanSources>;

  beforeAll(() => {
    scan = scanSources();
  });

  it("repère le vouvoiement et laisse passer le pluriel réciproque", () => {
    expect(formalAddress("Vérifiez votre connexion, puis réessayez.")).toEqual([
      "votre",
      "Vérifiez",
      "réessayez",
    ]);
    expect(formalAddress("Vous vous suivez")).toEqual([]);
    expect(formalAddress("Rendez-vous chez toi, assez tôt.")).toEqual([
      "vous",
      "Rendez",
    ]);
  });

  it("tutoie le joueur dans chaque texte de l'application", () => {
    expect(scan.offenders).toEqual([]);
  });

  it("n'autorise que des pluriels réciproques encore présents", () => {
    expect(
      RECIPROCAL_PHRASES.filter((phrase) => !scan.allowedSeen.has(phrase)),
    ).toEqual([]);
  });
});
