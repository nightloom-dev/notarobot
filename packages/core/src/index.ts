// The only entry of packages/core: pure (no network, no DOM, no Node built-ins).
export type { AnalyzerName, Classified, ClassifyEnv, Command } from "./command.ts";
export type {
  CommitFact,
  Fact,
  Facts,
  FactSet,
  FileFact,
  NoteCode,
  PackageFact,
  RowFact,
  TableFact,
  TextFact,
  Unit,
} from "./facts.ts";
export type {
  Answer,
  AnswerKey,
  Brief,
  BriefFact,
  Check,
  Kind,
  Plan,
  ScreenChoice,
  SizeBucket,
} from "./challenge.ts";
export { parse } from "./parse/index.ts";
export { classify, targetOf } from "./classify/index.ts";
export { answerKey, check, fill, flaggedPackage, plan } from "./challenge/index.ts";
export { brief } from "./brief/index.ts";
