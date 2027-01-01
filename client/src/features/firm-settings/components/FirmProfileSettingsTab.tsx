import { AlertCircle, Lock, Plus } from 'lucide-react';
import { type FormEvent, useState } from 'react';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  type FirmExpenseCategoryDto,
  type FirmSettingsDto,
  updateFirmProfileSettings,
} from '@/features/firm-settings/firmSettingsApi';
import {
  BANK_ACCOUNT_TYPES,
  type BankAccountType,
  EXPENSE_CATEGORY_CODE_PATTERN,
  firmProfileSettingsFormSchema,
} from '@/features/firm-settings/firmSettingsSchemas';
import { type ApiClientError, extractApiError } from '@/lib/apiClient';

export interface FirmProfileSettingsTabProps {
  settings: FirmSettingsDto;
  onSettingsUpdated: (settings: FirmSettingsDto, message: string) => void;
  onConflictStaleVersion: (err: ApiClientError) => void;
}

interface AddressFormState {
  line1: string;
  line2: string;
  city: string;
  state: string;
  stateCode: string;
  pincode: string;
  country: string;
}

interface ContactFormState {
  phone: string;
  alternatePhone: string;
  email: string;
  website: string;
}

interface BankFormState {
  accountHolderName: string;
  bankName: string;
  branchName: string;
  accountNumber: string;
  ifscCode: string;
  accountType: BankAccountType;
}

function buildInitialAddress(settings: FirmSettingsDto): AddressFormState {
  return {
    line1: settings.officeAddress?.line1 ?? '',
    line2: settings.officeAddress?.line2 ?? '',
    city: settings.officeAddress?.city ?? '',
    state: settings.officeAddress?.state ?? '',
    stateCode: settings.officeAddress?.stateCode ?? '',
    pincode: settings.officeAddress?.pincode ?? '',
    country: settings.officeAddress?.country ?? 'India',
  };
}

function buildInitialContact(settings: FirmSettingsDto): ContactFormState {
  return {
    phone: settings.contact?.phone ?? '',
    alternatePhone: settings.contact?.alternatePhone ?? '',
    email: settings.contact?.email ?? '',
    website: settings.contact?.website ?? '',
  };
}

function buildInitialBank(settings: FirmSettingsDto): BankFormState {
  return {
    accountHolderName: settings.bankAccount?.accountHolderName ?? '',
    bankName: settings.bankAccount?.bankName ?? '',
    branchName: settings.bankAccount?.branchName ?? '',
    accountNumber: settings.bankAccount?.accountNumber ?? '',
    ifscCode: settings.bankAccount?.ifscCode ?? '',
    accountType: settings.bankAccount?.accountType ?? 'current',
  };
}

export function FirmProfileSettingsTab({
  settings,
  onSettingsUpdated,
  onConflictStaleVersion,
}: FirmProfileSettingsTabProps) {
  const [includeOfficeAddress, setIncludeOfficeAddress] = useState(Boolean(settings.officeAddress));
  const [address, setAddress] = useState<AddressFormState>(() => buildInitialAddress(settings));
  const [includeContact, setIncludeContact] = useState(Boolean(settings.contact));
  const [contact, setContact] = useState<ContactFormState>(() => buildInitialContact(settings));
  const [barRegistrationNo, setBarRegistrationNo] = useState(settings.barRegistrationNo ?? '');
  const [pan, setPan] = useState(settings.pan ?? '');
  const [primaryGstin, setPrimaryGstin] = useState(settings.primaryGstin ?? '');
  const [includeBankAccount, setIncludeBankAccount] = useState(Boolean(settings.bankAccount));
  const [bank, setBank] = useState<BankFormState>(() => buildInitialBank(settings));
  const [invoiceTermsAndConditions, setInvoiceTermsAndConditions] = useState(
    settings.invoiceTermsAndConditions,
  );
  const [defaultInvoiceDueDays, setDefaultInvoiceDueDays] = useState(
    String(settings.defaultInvoiceDueDays),
  );
  const [categories, setCategories] = useState<FirmExpenseCategoryDto[]>(() =>
    settings.expenseCategories.map((c) => ({ ...c })),
  );
  const [newCategoryCode, setNewCategoryCode] = useState('');
  const [newCategoryLabel, setNewCategoryLabel] = useState('');
  const [categoryError, setCategoryError] = useState<string | null>(null);

  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [submitError, setSubmitError] = useState<ApiClientError | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const handleAddCategory = () => {
    setCategoryError(null);
    const code = newCategoryCode.trim().toUpperCase();
    const label = newCategoryLabel.trim();
    if (!EXPENSE_CATEGORY_CODE_PATTERN.test(code)) {
      setCategoryError('Code must be uppercase alphanumeric or underscore (max 40 chars).');
      return;
    }
    if (label.length === 0) {
      setCategoryError('Category label is required.');
      return;
    }
    if (categories.some((c) => c.code.toUpperCase() === code)) {
      setCategoryError(`Category code "${code}" already exists.`);
      return;
    }
    if (categories.some((c) => c.label.toLowerCase() === label.toLowerCase())) {
      setCategoryError(`Category label "${label}" already exists.`);
      return;
    }
    setCategories((prev) => [...prev, { code, label, isSystemDefault: false, isActive: true }]);
    setNewCategoryCode('');
    setNewCategoryLabel('');
  };

  const handleToggleCategory = (code: string) => {
    setCategoryError(null);
    const target = categories.find((c) => c.code === code);
    if (!target) return;
    const activeCount = categories.filter((c) => c.isActive).length;
    if (target.isActive && activeCount <= 1) {
      setCategoryError('At least one expense category must remain active.');
      return;
    }
    setCategories((prev) =>
      prev.map((c) => (c.code === code ? { ...c, isActive: !c.isActive } : c)),
    );
  };

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setFieldErrors({});
    setSubmitError(null);

    const parsedDueDays = Number(defaultInvoiceDueDays);
    const parsed = firmProfileSettingsFormSchema.safeParse({
      includeOfficeAddress,
      officeAddress: includeOfficeAddress ? address : undefined,
      includeContact,
      contact: includeContact ? contact : undefined,
      barRegistrationNo,
      pan,
      primaryGstin,
      includeBankAccount,
      bankAccount: includeBankAccount ? bank : undefined,
      invoiceTermsAndConditions,
      defaultInvoiceDueDays: Number.isNaN(parsedDueDays) ? -1 : parsedDueDays,
      expenseCategories: categories,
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
      const data = parsed.data;
      const updated = await updateFirmProfileSettings({
        expectedVersion: settings.version,
        officeAddress:
          data.includeOfficeAddress && data.officeAddress
            ? {
                line1: data.officeAddress.line1,
                line2: data.officeAddress.line2 || null,
                city: data.officeAddress.city,
                state: data.officeAddress.state,
                stateCode: data.officeAddress.stateCode,
                pincode: data.officeAddress.pincode,
                country: data.officeAddress.country,
              }
            : null,
        contact:
          data.includeContact && data.contact
            ? {
                phone: data.contact.phone || null,
                alternatePhone: data.contact.alternatePhone || null,
                email: data.contact.email || null,
                website: data.contact.website || null,
              }
            : null,
        barRegistrationNo: data.barRegistrationNo || null,
        pan: data.pan || null,
        primaryGstin: data.primaryGstin || null,
        bankAccount:
          data.includeBankAccount && data.bankAccount
            ? {
                accountHolderName: data.bankAccount.accountHolderName,
                bankName: data.bankAccount.bankName,
                branchName: data.bankAccount.branchName || null,
                accountNumber: data.bankAccount.accountNumber,
                ifscCode: data.bankAccount.ifscCode,
                accountType: data.bankAccount.accountType,
              }
            : null,
        invoiceTermsAndConditions: data.invoiceTermsAndConditions,
        defaultInvoiceDueDays: data.defaultInvoiceDueDays,
        expenseCategories: data.expenseCategories,
      });
      onSettingsUpdated(updated, `Firm profile settings saved (v${updated.version}).`);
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
    <form onSubmit={handleSubmit} noValidate className="space-y-6">
      <div
        aria-label="Locked locale and calendar baseline"
        className="flex flex-wrap items-center gap-2 rounded-lg border border-border bg-surface px-4 py-3 text-xs"
      >
        <Badge variant="default">
          <Lock className="h-3.5 w-3.5 text-muted-readable" aria-hidden="true" />
          <span>Currency: {settings.currency}</span>
        </Badge>
        <Badge variant="default">Timezone: {settings.timezone} (IST)</Badge>
        <Badge variant="default">
          Financial Year: April – March (Start Month: {settings.financialYearStartMonth})
        </Badge>
        <Badge variant="outline" className="tabular-nums">
          Settings Version: v{settings.version}
        </Badge>
      </div>

      {Object.keys(fieldErrors).length > 0 ? (
        <div
          role="alert"
          aria-live="assertive"
          className="rounded-md border border-brand-primary bg-canvas px-4 py-3 text-sm text-brand-primary"
        >
          <p className="flex items-center gap-2 font-semibold">
            <AlertCircle className="h-4 w-4" aria-hidden="true" />
            <span>Please fix the highlighted validation errors before saving.</span>
          </p>
        </div>
      ) : null}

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

      <Card>
        <CardHeader>
          <CardTitle className="text-lg">Office Address &amp; Contact Details</CardTitle>
          <CardDescription>
            Firm-private address and contact details used on internal records and invoice headers.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-5">
          <div className="space-y-4">
            <label className="inline-flex items-center gap-2 text-sm font-medium text-brand-primary">
              <input
                type="checkbox"
                checked={includeOfficeAddress}
                onChange={(e) => setIncludeOfficeAddress(e.target.checked)}
                className="h-4 w-4 rounded border-border accent-brand-primary"
              />
              <span>Configure Office Address</span>
            </label>

            {includeOfficeAddress ? (
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
                <div className="space-y-1.5 sm:col-span-2">
                  <Label htmlFor="office-line1">Address Line 1</Label>
                  <Input
                    id="office-line1"
                    value={address.line1}
                    hasError={Boolean(fieldErrors['officeAddress.line1'])}
                    onChange={(e) => setAddress((p) => ({ ...p, line1: e.target.value }))}
                  />
                  {fieldErrors['officeAddress.line1'] ? (
                    <p className="text-xs font-medium text-brand-primary">
                      {fieldErrors['officeAddress.line1']}
                    </p>
                  ) : null}
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="office-line2">Address Line 2 (Optional)</Label>
                  <Input
                    id="office-line2"
                    value={address.line2}
                    onChange={(e) => setAddress((p) => ({ ...p, line2: e.target.value }))}
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="office-city">City</Label>
                  <Input
                    id="office-city"
                    value={address.city}
                    hasError={Boolean(fieldErrors['officeAddress.city'])}
                    onChange={(e) => setAddress((p) => ({ ...p, city: e.target.value }))}
                  />
                  {fieldErrors['officeAddress.city'] ? (
                    <p className="text-xs font-medium text-brand-primary">
                      {fieldErrors['officeAddress.city']}
                    </p>
                  ) : null}
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="office-state">State</Label>
                  <Input
                    id="office-state"
                    value={address.state}
                    hasError={Boolean(fieldErrors['officeAddress.state'])}
                    onChange={(e) => setAddress((p) => ({ ...p, state: e.target.value }))}
                  />
                  {fieldErrors['officeAddress.state'] ? (
                    <p className="text-xs font-medium text-brand-primary">
                      {fieldErrors['officeAddress.state']}
                    </p>
                  ) : null}
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="office-state-code">GST State Code (2 digits)</Label>
                  <Input
                    id="office-state-code"
                    placeholder="27"
                    maxLength={2}
                    value={address.stateCode}
                    hasError={Boolean(fieldErrors['officeAddress.stateCode'])}
                    onChange={(e) => setAddress((p) => ({ ...p, stateCode: e.target.value }))}
                  />
                  {fieldErrors['officeAddress.stateCode'] ? (
                    <p className="text-xs font-medium text-brand-primary">
                      {fieldErrors['officeAddress.stateCode']}
                    </p>
                  ) : null}
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="office-pincode">Pincode</Label>
                  <Input
                    id="office-pincode"
                    placeholder="400001"
                    maxLength={6}
                    value={address.pincode}
                    hasError={Boolean(fieldErrors['officeAddress.pincode'])}
                    onChange={(e) => setAddress((p) => ({ ...p, pincode: e.target.value }))}
                  />
                  {fieldErrors['officeAddress.pincode'] ? (
                    <p className="text-xs font-medium text-brand-primary">
                      {fieldErrors['officeAddress.pincode']}
                    </p>
                  ) : null}
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="office-country">Country</Label>
                  <Input
                    id="office-country"
                    value={address.country}
                    hasError={Boolean(fieldErrors['officeAddress.country'])}
                    onChange={(e) => setAddress((p) => ({ ...p, country: e.target.value }))}
                  />
                </div>
              </div>
            ) : null}
          </div>

          <div className="border-t border-border pt-4 space-y-4">
            <label className="inline-flex items-center gap-2 text-sm font-medium text-brand-primary">
              <input
                type="checkbox"
                checked={includeContact}
                onChange={(e) => setIncludeContact(e.target.checked)}
                className="h-4 w-4 rounded border-border accent-brand-primary"
              />
              <span>Configure Firm Contact Details</span>
            </label>

            {includeContact ? (
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
                <div className="space-y-1.5">
                  <Label htmlFor="contact-phone">Phone</Label>
                  <Input
                    id="contact-phone"
                    value={contact.phone}
                    onChange={(e) => setContact((p) => ({ ...p, phone: e.target.value }))}
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="contact-alt-phone">Alternate Phone</Label>
                  <Input
                    id="contact-alt-phone"
                    value={contact.alternatePhone}
                    onChange={(e) => setContact((p) => ({ ...p, alternatePhone: e.target.value }))}
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="contact-email">Email</Label>
                  <Input
                    id="contact-email"
                    type="email"
                    value={contact.email}
                    hasError={Boolean(fieldErrors['contact.email'])}
                    onChange={(e) => setContact((p) => ({ ...p, email: e.target.value }))}
                  />
                  {fieldErrors['contact.email'] ? (
                    <p className="text-xs font-medium text-brand-primary">
                      {fieldErrors['contact.email']}
                    </p>
                  ) : null}
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="contact-website">Website</Label>
                  <Input
                    id="contact-website"
                    placeholder="https://example.in"
                    value={contact.website}
                    hasError={Boolean(fieldErrors['contact.website'])}
                    onChange={(e) => setContact((p) => ({ ...p, website: e.target.value }))}
                  />
                  {fieldErrors['contact.website'] ? (
                    <p className="text-xs font-medium text-brand-primary">
                      {fieldErrors['contact.website']}
                    </p>
                  ) : null}
                </div>
              </div>
            ) : null}
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-lg">Tax Identity &amp; Single Bank Account</CardTitle>
          <CardDescription>
            Single primary GSTIN and single primary bank account policy applies in v1.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-5">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <div className="space-y-1.5">
              <Label htmlFor="firm-bar-reg">Bar Registration No.</Label>
              <Input
                id="firm-bar-reg"
                value={barRegistrationNo}
                onChange={(e) => setBarRegistrationNo(e.target.value)}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="firm-pan">Firm PAN</Label>
              <Input
                id="firm-pan"
                placeholder="ABCDE1234F"
                className="font-mono uppercase"
                value={pan}
                hasError={Boolean(fieldErrors.pan)}
                onChange={(e) => setPan(e.target.value.toUpperCase())}
              />
              {fieldErrors.pan ? (
                <p className="text-xs font-medium text-brand-primary">{fieldErrors.pan}</p>
              ) : null}
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="firm-primary-gstin">Primary GSTIN</Label>
              <Input
                id="firm-primary-gstin"
                placeholder="27ABCDE1234F1Z5"
                className="font-mono uppercase"
                value={primaryGstin}
                hasError={Boolean(fieldErrors.primaryGstin)}
                onChange={(e) => setPrimaryGstin(e.target.value.toUpperCase())}
              />
              {fieldErrors.primaryGstin ? (
                <p className="text-xs font-medium text-brand-primary">{fieldErrors.primaryGstin}</p>
              ) : null}
            </div>
          </div>

          <fieldset className="rounded-lg border border-border p-4 space-y-4">
            <legend className="px-2 text-sm font-semibold text-brand-primary">
              Single Primary Bank Account
            </legend>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className="inline-flex items-center gap-2 text-sm text-brand-primary">
                <input
                  type="checkbox"
                  checked={includeBankAccount}
                  onChange={(e) => setIncludeBankAccount(e.target.checked)}
                  className="h-4 w-4 rounded border-border accent-brand-primary"
                />
                <span>Enable primary bank account details</span>
              </label>
              <p className="text-xs text-muted-readable">
                Single bank account per firm (OOS-11). Clear checkbox to remove bank details.
              </p>
            </div>

            {includeBankAccount ? (
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
                <div className="space-y-1.5">
                  <Label htmlFor="bank-holder">Account Holder Name</Label>
                  <Input
                    id="bank-holder"
                    value={bank.accountHolderName}
                    hasError={Boolean(fieldErrors['bankAccount.accountHolderName'])}
                    onChange={(e) => setBank((p) => ({ ...p, accountHolderName: e.target.value }))}
                  />
                  {fieldErrors['bankAccount.accountHolderName'] ? (
                    <p className="text-xs font-medium text-brand-primary">
                      {fieldErrors['bankAccount.accountHolderName']}
                    </p>
                  ) : null}
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="bank-name">Bank Name</Label>
                  <Input
                    id="bank-name"
                    value={bank.bankName}
                    hasError={Boolean(fieldErrors['bankAccount.bankName'])}
                    onChange={(e) => setBank((p) => ({ ...p, bankName: e.target.value }))}
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="bank-branch">Branch Name (Optional)</Label>
                  <Input
                    id="bank-branch"
                    value={bank.branchName}
                    onChange={(e) => setBank((p) => ({ ...p, branchName: e.target.value }))}
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="bank-account-no">Account Number</Label>
                  <Input
                    id="bank-account-no"
                    className="font-mono tabular-nums"
                    value={bank.accountNumber}
                    hasError={Boolean(fieldErrors['bankAccount.accountNumber'])}
                    onChange={(e) => setBank((p) => ({ ...p, accountNumber: e.target.value }))}
                  />
                  {fieldErrors['bankAccount.accountNumber'] ? (
                    <p className="text-xs font-medium text-brand-primary">
                      {fieldErrors['bankAccount.accountNumber']}
                    </p>
                  ) : null}
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="bank-ifsc">IFSC Code</Label>
                  <Input
                    id="bank-ifsc"
                    placeholder="HDFC0001234"
                    className="font-mono uppercase"
                    value={bank.ifscCode}
                    hasError={Boolean(fieldErrors['bankAccount.ifscCode'])}
                    onChange={(e) =>
                      setBank((p) => ({ ...p, ifscCode: e.target.value.toUpperCase() }))
                    }
                  />
                  {fieldErrors['bankAccount.ifscCode'] ? (
                    <p className="text-xs font-medium text-brand-primary">
                      {fieldErrors['bankAccount.ifscCode']}
                    </p>
                  ) : null}
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="bank-type">Account Type</Label>
                  <select
                    id="bank-type"
                    value={bank.accountType}
                    onChange={(e) =>
                      setBank((p) => ({ ...p, accountType: e.target.value as BankAccountType }))
                    }
                    className="flex h-10 w-full rounded-md border border-border bg-surface px-3 py-2 text-sm text-brand-primary focus-visible:border-accent focus-visible:outline-2 focus-visible:outline-accent"
                  >
                    {BANK_ACCOUNT_TYPES.map((type) => (
                      <option key={type} value={type}>
                        {type.charAt(0).toUpperCase() + type.slice(1)}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            ) : null}
          </fieldset>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-lg">Invoice Terms &amp; Document Asset References</CardTitle>
          <CardDescription>
            Terms printed on invoice PDFs and read-only references for branding assets linked via
            Document Vault in M5.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <div className="space-y-1.5">
              <Label htmlFor="invoice-due-days">Default Invoice Due Days</Label>
              <Input
                id="invoice-due-days"
                type="number"
                min={0}
                max={365}
                value={defaultInvoiceDueDays}
                hasError={Boolean(fieldErrors.defaultInvoiceDueDays)}
                onChange={(e) => setDefaultInvoiceDueDays(e.target.value)}
              />
              {fieldErrors.defaultInvoiceDueDays ? (
                <p className="text-xs font-medium text-brand-primary">
                  {fieldErrors.defaultInvoiceDueDays}
                </p>
              ) : null}
            </div>
            <div className="space-y-1.5">
              <Label>Logo Document Reference</Label>
              <p className="rounded-md border border-border bg-canvas px-3 py-2 font-mono text-xs text-muted-readable">
                {settings.logoDocumentId ?? 'Not linked (Document Vault in M5)'}
              </p>
            </div>
            <div className="space-y-1.5">
              <Label>Letterhead Document Reference</Label>
              <p className="rounded-md border border-border bg-canvas px-3 py-2 font-mono text-xs text-muted-readable">
                {settings.letterheadDocumentId ?? 'Not linked (Document Vault in M5)'}
              </p>
            </div>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="invoice-terms">Invoice Terms &amp; Conditions</Label>
            <textarea
              id="invoice-terms"
              rows={4}
              maxLength={4000}
              value={invoiceTermsAndConditions}
              onChange={(e) => setInvoiceTermsAndConditions(e.target.value)}
              className="w-full rounded-md border border-border bg-surface px-3 py-2 text-sm text-brand-primary focus-visible:border-accent focus-visible:outline-2 focus-visible:outline-accent"
            />
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-lg">Expense Categories</CardTitle>
          <CardDescription>
            Includes the 7 canonical system defaults plus optional firm-specific categories. At
            least one category must stay active.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <ul className="divide-y divide-border rounded-md border border-border">
            {categories.map((cat) => (
              <li
                key={cat.code}
                className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 text-sm"
              >
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-medium text-brand-primary">{cat.label}</span>
                  <span className="font-mono text-xs text-muted-readable">{cat.code}</span>
                  <Badge variant={cat.isSystemDefault ? 'default' : 'outline'}>
                    {cat.isSystemDefault ? 'System Default' : 'Custom'}
                  </Badge>
                </div>
                <label className="inline-flex items-center gap-2 text-xs text-brand-primary">
                  <input
                    type="checkbox"
                    aria-label={`Active status for ${cat.label}`}
                    checked={cat.isActive}
                    onChange={() => handleToggleCategory(cat.code)}
                    className="h-4 w-4 rounded border-border accent-brand-primary"
                  />
                  <span>{cat.isActive ? 'Active' : 'Inactive'}</span>
                </label>
              </li>
            ))}
          </ul>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
            <div className="space-y-1.5">
              <Label htmlFor="new-category-code">Custom Category Code</Label>
              <Input
                id="new-category-code"
                placeholder="TRAVEL_LOCAL"
                value={newCategoryCode}
                onChange={(e) => setNewCategoryCode(e.target.value.toUpperCase())}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="new-category-label">Custom Category Label</Label>
              <Input
                id="new-category-label"
                placeholder="Local Travel"
                value={newCategoryLabel}
                onChange={(e) => setNewCategoryLabel(e.target.value)}
              />
            </div>
            <Button type="button" variant="secondary" onClick={handleAddCategory}>
              <Plus className="h-4 w-4" aria-hidden="true" />
              <span>Add Category</span>
            </Button>
          </div>
          {categoryError ? (
            <p role="alert" className="text-xs font-medium text-brand-primary">
              {categoryError}
            </p>
          ) : null}
          {fieldErrors.expenseCategories ? (
            <p role="alert" className="text-xs font-medium text-brand-primary">
              {fieldErrors.expenseCategories}
            </p>
          ) : null}
        </CardContent>
      </Card>

      <div className="flex justify-end">
        <Button type="submit" variant="accent" disabled={submitting}>
          {submitting ? 'Saving Profile...' : 'Save Profile Settings'}
        </Button>
      </div>
    </form>
  );
}
