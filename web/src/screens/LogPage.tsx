// The log screen: stream D's LOG_SCREEN program, reading history through `Query("log")`.
import { Renderer } from "@openuidev/react-lang";
import { useEffect, useState } from "react";
import type { ToolProvider } from "../live/index.ts";
import { library, LOG_SCREEN, LogScreenView } from "../views/index.ts";

const TITLE = "What you read before it ran";

// ponytail: until LOG_SCREEN lands on main, the view gets the log straight from the tool; drop then.
function Direct({ tools }: { tools: ToolProvider }) {
  const [log, setLog] = useState<unknown>(null);
  useEffect(() => {
    void tools.log?.({ limit: 50 }).then(setLog);
  }, [tools]);
  return <LogScreenView props={{ title: TITLE, log }} renderNode={() => null} />;
}

export function LogPage({ tools }: { tools: ToolProvider }) {
  if (!LOG_SCREEN) return <Direct tools={tools} />;
  return <Renderer response={LOG_SCREEN} library={library} toolProvider={tools} />;
}
