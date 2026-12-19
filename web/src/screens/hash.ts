// Hash routes (#/log, #/s/<slug>): no server rewrites needed on the daemon or on Vercel.
import { useEffect, useState } from "react";

/** The route after `#/`, kept in step with the address bar. */
export function useRoute(): string {
  const read = () => location.hash.replace(/^#\/?/, "");
  const [route, setRoute] = useState(read);
  useEffect(() => {
    const onChange = () => {
      setRoute(read());
      window.scrollTo(0, 0);
    };
    addEventListener("hashchange", onChange);
    return () => removeEventListener("hashchange", onChange);
  }, []);
  return route;
}
