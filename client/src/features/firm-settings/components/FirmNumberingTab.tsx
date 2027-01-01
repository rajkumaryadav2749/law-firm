import { AlertCircle, RefreshCw } from 'lucide-react';
import { type FormEvent, useEffect, useState } from 'react';

import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  type FirmCounterPreviewDto,
  type FirmSettingsDto,
  listFirmNumberingCounters,
  updateFirmNumberingPrefixes,
} from '@/features/firm-settings/firmSettingsApi';
import {
  firmNumberingPrefixesFormSchema,
  formatSampleSequenceNumber,
  getCurrentIstFinancialYear,
  isValidFinancialYearString,
  NUMBERING_SEPARATORS,
  type NumberingSeparator,
  SERIES_PREFIX_LABELS,
} from '@/features/firm-settings/firmSettingsSchemas';
import { type ApiClientError, extractApiError } from '@/lib/apiClient';

export interface FirmNumberingTabProps {
  settings: FirmSettingsDto;
  onSettingsUpdated: (settings: FirmSettingsDto, message: string) => void;
  onConflictStaleVersion: (err: ApiClientError) => void;
}

const SERIES_LABEL_BY_TYPE = new Map(SERIES_PREFIX_LABELS.map((s) => [s.numberType, s.label]));

export function FirmNumberingTab({
  settings,
  onSettingsUpdated,
  onConflictStaleVersion,
}: FirmNumberingTabProps) {
  const [prefixes, setPrefixes] = useState(() => ({ ...settings.numberingPrefixes }));
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [submitError, setSubmitError] = useState<ApiClientError | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const defaultFy = getCurrentIstFinancialYear();
  const [fyInput, setFyInput] = useState(defaultFy);
  const [appliedFy, setAppliedFy] = useState(defaultFy);
  const [fyError, setFyError] = useState<string | null>(null);
  const [counters, setCounters] = useState<FirmCounterPreviewDto[]>([]);
  const [countersLoadedKey, setCountersLoadedKey] = useState<string | null>(null);
  const [countersError, setCountersError] = useState<ApiClientError | null>(null);
  const [countersTick, setCountersTick] = useState(0);

  const requestKey = `${appliedFy}|${settings.version}|${countersTick}`;
  const countersLoading = countersLoadedKey !== requestKey;

  useEffect(() => {
    let cancelled = false;
    listFirmNumberingCounters({ financialYear: appliedFy })
      .then((res) => {
        if (cancelled) return;
        setCounters(res.counters);
        setCountersError(null);
        setCountersLoadedKey(requestKey);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setCountersError(extractApiError(err));
        setCounters([]);
        setCountersLoadedKey(requestKey);
      });
    return () => {
      cancelled = true;
    };
  }, [appliedFy, requestKey]);

  const handleApplyFy = () => {
    const trimmed = fyInput.trim();
    if (!isValidFinancialYearString(trimmed)) {
      setFyError('Enter a valid consecutive FY in YYYY-YY format (e.g. 2026-27).');
      return;
    }
    setFyError(null);
    setAppliedFy(trimmed);
  };

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setFieldErrors({});
    setSubmitError(null);

    const parsed = firmNumberingPrefixesFormSchema.safeParse({
      ...prefixes,
      sequencePadding: Number(prefixes.sequencePadding),
    });

    if (!parsed.success) {
      const nextErrors: Record<string, string> = {};
      for (const issue of parsed.error.issues) {
        const key = issue.path.join('.') || 'form';
        if (!nextErrors[key]) {
          nextErrors[key] = issue.message;
        }
      }
      setFieldErrors(nextErrors);
      return;
    }

    setSubmitting(true);
    try {
      const updated = await updateFirmNumberingPrefixes({
        expectedVersion: settings.version,
        numberingPrefixes: parsed.data,
      });
      onSettingsUpdated(updated, `Numbering prefixes saved (v${updated.version}).`);
    } catch (err: unknown) {
      const normalized = extractApiError(err);
      if (normalized.status === 409) {
        onConflictStaleVersion(normalized);
      } else {
        setSubmitError(normalized);
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader>
          <CardTitle className="text-lg">Series Prefixes &amp; Formatting</CardTitle>
          <CardDescription>
            All 7 series prefixes must be pairwise unique within this firm. Updating prefixes only
            affects future allocations and never rewrites historical numbers.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleSubmit} noValidate className="space-y-5">
            {submitError ? (
              <div
                role="alert"
                className="rounded-md border border-brand-primary bg-surface px-4 py-3 text-sm text-brand-primary"
              >
                <p className="font-semibold">{submitError.message}</p>
                {submitError.requestId ? (
                  <p className="mt-1 font-mono text-xs text-muted-readable">
                    Request ID: {submitError.requestId}
                  </p>
                ) : null}
              </div>
            ) : null}

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {SERIES_PREFIX_LABELS.map((series) => {
                const value = prefixes[series.key];
                const sample = formatSampleSequenceNumber({
                  prefix: value,
                  financialYear: appliedFy,
                  padding: Number(prefixes.sequencePadding) || 3,
                  separator: prefixes.separator,
                });
                return (
                  <div key={series.key} className="space-y-1.5">
                    <Label htmlFor={`prefix-${series.key}`}>{series.label} Prefix</Label>
                    <Input
                      id={`prefix-${series.key}`}
                      className="font-mono uppercase"
                      value={value}
                      hasError={Boolean(fieldErrors[series.key])}
                      onChange={(e) =>
                        setPrefixes((prev) => ({
                          ...prev,
                          [series.key]: e.target.value.toUpperCase(),
                        }))
                      }
                    />
                    <p className="font-mono text-xs text-muted-readable tabular-nums">
                      Preview: {sample}
                    </p>
                    {fieldErrors[series.key] ? (
                      <p role="alert" className="text-xs font-medium text-brand-primary">
                        {fieldErrors[series.key]}
                      </p>
                    ) : null}
                  </div>
                );
              })}

              <div className="space-y-1.5">
                <Label htmlFor="sequence-padding">Sequence Padding (3–6 digits)</Label>
                <Input
                  id="sequence-padding"
                  type="number"
                  min={3}
                  max={6}
                  value={prefixes.sequencePadding}
                  hasError={Boolean(fieldErrors.sequencePadding)}
                  onChange={(e) =>
                    setPrefixes((prev) => ({ ...prev, sequencePadding: Number(e.target.value) }))
                  }
                />
                {fieldErrors.sequencePadding ? (
                  <p className="text-xs font-medium text-brand-primary">
                    {fieldErrors.sequencePadding}
                  </p>
                ) : null}
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="sequence-separator">Separator</Label>
                <select
                  id="sequence-separator"
                  value={prefixes.separator}
                  onChange={(e) =>
                    setPrefixes((prev) => ({
                      ...prev,
                      separator: e.target.value as NumberingSeparator,
                    }))
                  }
                  className="flex h-10 w-full rounded-md border border-border bg-surface px-3 py-2 text-sm text-brand-primary focus-visible:border-accent focus-visible:outline-2 focus-visible:outline-accent"
                >
                  {NUMBERING_SEPARATORS.map((sep) => (
                    <option key={sep} value={sep}>
                      {sep === '/' ? 'Slash (/)' : 'Hyphen (-)'}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="flex justify-end">
              <Button type="submit" variant="accent" disabled={submitting}>
                {submitting ? 'Saving Prefixes...' : 'Save Numbering Prefixes'}
              </Button>
            </div>
          </form>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-lg">Financial Year Sequence Counters</CardTitle>
          <CardDescription>
            Allocated and cancelled numbers are permanently reserved and never reused (C16-11).
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex flex-wrap items-end gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="fy-filter-input">Financial Year (YYYY-YY)</Label>
              <Input
                id="fy-filter-input"
                placeholder="2026-27"
                className="w-36 font-mono tabular-nums"
                value={fyInput}
                hasError={Boolean(fyError)}
                onChange={(e) => setFyInput(e.target.value)}
              />
            </div>
            <Button type="button" variant="secondary" size="sm" onClick={handleApplyFy}>
              Apply FY
            </Button>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => setCountersTick((t) => t + 1)}
            >
              <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Refresh Counters</span>
            </Button>
          </div>

          {fyError ? (
            <p role="alert" className="text-xs font-medium text-brand-primary">
              {fyError}
            </p>
          ) : null}

          {countersLoading ? (
            <div className="space-y-2" aria-label="Loading sequence counters">
              {[1, 2, 3].map((row) => (
                <div key={row} className="h-10 animate-pulse rounded bg-canvas" />
              ))}
            </div>
          ) : countersError ? (
            <div
              role="alert"
              className="rounded-md border border-brand-primary bg-canvas px-4 py-3 text-sm text-brand-primary"
            >
              <p className="flex items-center gap-2 font-semibold">
                <AlertCircle className="h-4 w-4" aria-hidden="true" />
                <span>{countersError.message}</span>
              </p>
              {countersError.requestId ? (
                <p className="mt-1 font-mono text-xs text-muted-readable">
                  Request ID: {countersError.requestId}
                </p>
              ) : null}
            </div>
          ) : (
            <div className="overflow-x-auto rounded-md border border-border">
              <table className="w-full min-w-[640px] border-collapse text-left text-sm">
                <thead className="bg-brand-primary text-surface">
                  <tr>
                    <th scope="col" className="px-4 py-2.5 text-xs font-semibold uppercase">
                      Series
                    </th>
                    <th scope="col" className="px-4 py-2.5 text-xs font-semibold uppercase">
                      Prefix
                    </th>
                    <th
                      scope="col"
                      className="px-4 py-2.5 text-right text-xs font-semibold uppercase"
                    >
                      Current Sequence
                    </th>
                    <th scope="col" className="px-4 py-2.5 text-xs font-semibold uppercase">
                      Next Preview
                    </th>
                    <th
                      scope="col"
                      className="px-4 py-2.5 text-right text-xs font-semibold uppercase"
                    >
                      Reserved Cancelled Numbers
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border bg-surface">
                  {counters.map((counter) => (
                    <tr key={counter.numberType} className="hover:bg-canvas/50">
                      <td className="px-4 py-2.5 font-medium text-brand-primary">
                        {SERIES_LABEL_BY_TYPE.get(counter.numberType) ?? counter.numberType}
                      </td>
                      <td className="px-4 py-2.5 font-mono text-xs text-muted-readable">
                        {counter.prefix}
                      </td>
                      <td className="px-4 py-2.5 text-right font-mono tabular-nums text-brand-primary">
                        {counter.currentValue}
                      </td>
                      <td className="px-4 py-2.5 font-mono text-xs tabular-nums text-brand-primary">
                        {counter.nextFormattedPreview}
                      </td>
                      <td className="px-4 py-2.5 text-right font-mono tabular-nums text-brand-primary">
                        {counter.reservedCancelledCount}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
