// The log screen: stream D's LOG_SCREEN program, reading history through `Query("log")`.
import { Renderer } from "@openuidev/react-lang";
import type { ToolProvider } from "../live/index.ts";
import { library, LOG_SCREEN } from "../views/index.ts";

export function LogPage({ tools }: { tools: ToolProvider }) {
  return <Renderer response={LOG_SCREEN} library={library} toolProvider={tools} />;
}
