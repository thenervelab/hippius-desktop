"use client";

import { useEffect, useState } from "react";
import { useAtomValue } from "jotai";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { SegmentedControl } from "@/components/ui/SegmentedControl";
import { dayOf, SAVE_DATE } from "@/components/page-sections/shares/rules/ExpiryEditor";
import { useStepBack } from "@/components/page-sections/shares/rules/stepBack";
import { expirySummary } from "@/components/page-sections/shares/rules/ruleSummaries";
import { serverCapabilitiesAtom } from "@/app/lib/global-atoms/sharesAtoms";
import { getExpiryDayRange, type ExpiryDayRange, type ShareTtl } from "@/app/lib/tauri/shares";

import { CANCEL, endsOn, ENDS_ON, EXPIRES, LINK_EXPIRES, PICK_DATE } from "./copy";
import SettingRow from "./SettingRow";

/** The lifetimes a link can have, in the design's order with Never first. */
const EXPIRY_CHOICES: ReadonlyArray<{ value: ShareTtl; label: string }> = [
  { value: "never", label: "Never" },
  { value: "24h", label: "1 day" },
  { value: "7d", label: "7 days" },
  { value: "30d", label: "30 days" },
];

/** The design's 30px track, its choices tight enough for four beside "Expires". */
const SEGMENT_CLASS =
  "py-0.5 [&>button]:h-6 [&>button]:min-w-0 [&>button]:px-2.5 [&>span]:bottom-0.5 [&>span]:top-0.5";

/** "Expires" for a link that is not made yet. */
export function NewLinkExpiryRow({ value, onChange }: { value: ShareTtl; onChange: (next: ShareTtl) => void }) {
  return (
    <SettingRow label={EXPIRES} testId="link-expiry" wide>
      <SegmentedControl
        ariaLabel={LINK_EXPIRES}
        options={EXPIRY_CHOICES}
        value={value}
        onChange={onChange}
        className={SEGMENT_CLASS}
      />
    </SettingRow>
  );
}

/**
 * "Expires" for the finished link. Picking a choice changes the link at once,
 * counted from now. Under it, the day the link ends, and where the server
 * takes one (`share_expiry_date`) a way to end it on a chosen day instead.
 * Which days can be picked comes from Rust.
 */
export function FinishedLinkExpiryRow({
  ttl,
  expiresAt,
  saving,
  onChange,
  onDate,
}: {
  /** The preset the link has, or `null` when it ends on a chosen day. */
  ttl: ShareTtl | null;
  /** RFC 3339, `null` when it never ends. */
  expiresAt: string | null;
  saving: boolean;
  /** Absent for a link whose expiry is not changed here: it is then only stated. */
  onChange?: (next: ShareTtl) => void;
  /** End it on a chosen day ("YYYY-MM-DD"); absent where only presets are taken. */
  onDate?: (day: string) => void;
}) {
  const caps = useAtomValue(serverCapabilitiesAtom);
  const datesOffered = Boolean(onDate) && caps?.share_expiry_date === true;
  // Asked of Rust once the date is offered: a local answer, no request.
  const [range, setRange] = useState<ExpiryDayRange | null>(null);
  useEffect(() => {
    if (!datesOffered) return;
    let alive = true;
    getExpiryDayRange()
      .then((answer) => {
        if (alive) setRange(answer);
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [datesOffered]);

  // The day a dated link ends on, so the picker opens on it.
  const savedDay = ttl === null ? dayOf(expiresAt) : "";
  const [picking, setPicking] = useState(false);
  useStepBack(picking, (closing) => {
    if (closing) return false;
    setPicking(false);
    return true;
  });
  const [day, setDay] = useState(savedDay);
  useEffect(() => {
    if (!savedDay) return;
    setDay(savedDay);
    setPicking(false);
  }, [savedDay]);

  if (!onChange) {
    return (
      <SettingRow label={EXPIRES} testId="link-expiry">
        <span className="text-body-03 text-drive-text-muted">{expirySummary(expiresAt).value}</span>
      </SettingRow>
    );
  }

  const days = datesOffered ? range : null;
  // Nothing to save until a day Rust offers is chosen, other than the one the link has.
  const canSave = days !== null && day >= days.min && day <= days.max && day !== savedDay;

  return (
    <div className="flex flex-col" data-testid="link-expiry">
      <SettingRow label={EXPIRES} wide>
        <SegmentedControl
          ariaLabel={LINK_EXPIRES}
          options={EXPIRY_CHOICES}
          value={ttl}
          disabled={saving}
          onChange={(next) => {
            setPicking(false);
            onChange(next);
          }}
          className={SEGMENT_CLASS}
        />
      </SettingRow>
      {(expiresAt !== null || days) && (
        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 pb-1 text-body-04">
          <span className="text-drive-text-muted" data-testid="link-expiry-ends">
            {expiresAt !== null && endsOn(expirySummary(expiresAt).value)}
          </span>
          {days && (
            <button
              type="button"
              aria-expanded={picking}
              onClick={() => setPicking((open) => !open)}
              className="rounded text-drive-accent-link hover:underline focus-visible:underline focus-visible:outline-none"
            >
              {picking ? CANCEL : PICK_DATE}
            </button>
          )}
        </div>
      )}
      {picking && days && onDate && (
        <form
          className="flex items-center gap-2 pb-2 pt-1"
          onSubmit={(event) => {
            event.preventDefault();
            if (canSave && !saving) onDate(day);
          }}
        >
          <Input
            type="date"
            aria-label={ENDS_ON}
            value={day}
            min={days.min}
            max={days.max}
            disabled={saving}
            onChange={(event) => setDay(event.target.value)}
            fieldSize="dialog"
            wrapperClassName="min-w-0 flex-1"
          />
          <Button type="submit" variant="primary" size="xs" loading={saving} disabled={!canSave}>
            {SAVE_DATE}
          </Button>
        </form>
      )}
    </div>
  );
}
