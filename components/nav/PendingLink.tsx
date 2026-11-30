"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { Loader2 } from "lucide-react";

/**
 * A link that answers the tap at once. The press highlight ends when the finger lifts, so a link to a page that takes a
 * moment to come up (the workout logger, the whole plan) looks dead in between. From the tap it shows `pending` (a
 * spinner and a short word) in place of its children; a repeat tap does nothing; the page changing ends it, and so does
 * 8 s, so a link that never got there is a link again.
 */
export function PendingLink({ href, pending, children, className, prefetch = true }: { href: string; pending: string; children: React.ReactNode; className?: string; prefetch?: boolean }) {
  const [going, setGoing] = useState(false);
  useEffect(() => {
    if (!going) return;
    const t = setTimeout(() => setGoing(false), 8000);
    return () => clearTimeout(t);
  }, [going]);
  return (
    <Link
      href={href}
      prefetch={prefetch}
      aria-busy={going}
      onClick={(e) => {
        if (going) return e.preventDefault();
        if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
        setGoing(true);
      }}
      className={className}
    >
      {going ? (
        <>
          <Loader2 aria-hidden className="mr-2 h-4 w-4 animate-spin" /> {pending}
        </>
      ) : (
        children
      )}
    </Link>
  );
}
