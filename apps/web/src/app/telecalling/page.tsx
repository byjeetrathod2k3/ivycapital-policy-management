'use client';

import React, { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowRight,
  CheckCircle2,
  PhoneCall,
  Save,
  Search,
  Sparkles,
  UserCheck,
  UserPlus,
} from 'lucide-react';
import { apiRequest } from '@/lib/api';
import { useNotch } from '@/components/ui/NotchNotification';
import {
  isValidEmail,
  isValidPan,
  isValidPhoneIN,
  normalizeEmail,
  normalizePan,
  normalizePhoneIN,
  normalizeVehicleReg,
} from '@/lib/normalize';
import {
  DynamicFormRenderer,
  ErrorState,
  LoadingSkeleton,
  PageHeader,
  Select,
  StatusBadge,
  formatDateIST,
} from '@/components/ui/Primitives';

const CALL_OUTCOMES = [
  'ANSWERED',
  'NO_ANSWER',
  'BUSY',
  'CALLBACK_REQUESTED',
  'INTERESTED',
  'NOT_INTERESTED',
  'INCORRECT_NUMBER',
  'DOCUMENTS_REQUESTED',
  'QUOTATION_REQUESTED',
  'FOLLOW_UP_SCHEDULED',
  'DO_NOT_CONTACT',
] as const;

export default function TelecallingPage() {
  const qc = useQueryClient();
  const router = useRouter();
  const notch = useNotch();

  const [mode, setMode] = useState<'intake' | 'queue'>('intake');

  // Queue state
  const [selectedLead, setSelectedLead] = useState<any>(null);
  const [outcome, setOutcome] = useState<string>('INTERESTED');
  const [notes, setNotes] = useState('');
  const [nextFollowUpAt, setNextFollowUpAt] = useState('');
  const [dynamicAttrs, setDynamicAttrs] = useState<Record<string, any>>({});
  const [draftSavedAt, setDraftSavedAt] = useState<string | null>(null);

  // One-Page Intake + Phone Auto-Lookup state
  const [phoneInput, setPhoneInput] = useState('');
  const [queueSearch, setQueueSearch] = useState('');
  const [matchedCustomer, setMatchedCustomer] = useState<any>(null);
  const [lookupResult, setLookupResult] = useState<{ customers: any[]; openLeads: any[] } | null>(null);
  const [lookupLoading, setLookupLoading] = useState(false);

  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [pan, setPan] = useState('');
  const [dobSelf, setDobSelf] = useState('');
  const [addressLine1, setAddressLine1] = useState('');
  const [city, setCity] = useState('');
  const [referralAgentId, setReferralAgentId] = useState('');
  const [productCategoryCode, setProductCategoryCode] = useState('CAR');
  const [priority, setPriority] = useState<'LOW' | 'MEDIUM' | 'HIGH' | 'URGENT'>('MEDIUM');
  const [selectedAssetId, setSelectedAssetId] = useState('');
  const [regNumber, setRegNumber] = useState('');
  const [assetMake, setAssetMake] = useState('');
  const [assetModel, setAssetModel] = useState('');
  const [propertyAddress, setPropertyAddress] = useState('');
  const [intakeSummary, setIntakeSummary] = useState('');
  const [intakeAttrs, setIntakeAttrs] = useState<Record<string, any>>({});
  const [intakeOutcome, setIntakeOutcome] = useState('INTERESTED');
  const [intakeNotes, setIntakeNotes] = useState('');
  const [intakeFollowUpAt, setIntakeFollowUpAt] = useState('');
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  const { data: queueData, isLoading, error } = useQuery({
    queryKey: ['telecalling-queue'],
    queryFn: () =>
      apiRequest<{ leads: any[]; recentCalls: any[]; categories: any[]; referralAgents: any[] }>(
        '/telecalling/queue',
      ),
  });

  const leads = queueData?.leads || [];
  const categories = queueData?.categories || [];
  const referralAgents = queueData?.referralAgents || [];
  const activeLead = selectedLead || leads[0] || null;
  const activeCategory = categories.find((c) => c.code === activeLead?.productCategoryCode);
  const schemaFields = Array.isArray(activeCategory?.fieldSchema) ? activeCategory.fieldSchema : [];

  const intakeCategory =
    categories.find((c) => c.code === productCategoryCode) || categories[0] || null;
  const intakeSchemaFields = Array.isArray(intakeCategory?.fieldSchema)
    ? intakeCategory.fieldSchema
    : [];
  const intakeSchemaKeys = new Set(intakeSchemaFields.map((f: any) => f.key));

  const categoryText = `${intakeCategory?.code || ''} ${intakeCategory?.name || ''}`;
  const assetInputKind: 'VEHICLE' | 'PROPERTY' | 'NONE' =
    /car|bike|two.?wheeler|commercial.?vehicle|motor|vehicle/i.test(categoryText)
      ? 'VEHICLE'
      : /property|fire|home|building|shop/i.test(categoryText)
      ? 'PROPERTY'
      : 'NONE';

  const showFallbackReg = assetInputKind === 'VEHICLE' && !intakeSchemaKeys.has('registrationNumber');
  const showFallbackMake = assetInputKind === 'VEHICLE' && !intakeSchemaKeys.has('make');
  const showFallbackModel = assetInputKind === 'VEHICLE' && !intakeSchemaKeys.has('model');
  const showFallbackVehicleBox = showFallbackReg || showFallbackMake || showFallbackModel;
  const showFallbackPropertyBox =
    assetInputKind === 'PROPERTY' &&
    !intakeSchemaKeys.has('propertyAddress') &&
    !intakeSchemaKeys.has('riskAddress');

  useEffect(() => {
    if (categories.length > 0 && !categories.some((c) => c.code === productCategoryCode)) {
      setProductCategoryCode(categories[0].code);
    }
  }, [categories, productCategoryCode]);

  const runPhoneLookup = async (raw: string, signal?: AbortSignal) => {
    const digits = raw.replace(/\D/g, '');
    if (digits.length < 4) {
      setLookupResult(null);
      return;
    }
    setLookupLoading(true);
    try {
      const res = await apiRequest<{ customers: any[]; openLeads: any[] }>(
        `/telecalling/lookup-phone?phone=${encodeURIComponent(raw)}`,
        signal ? { signal } : undefined,
      );
      setLookupResult(res);
      if (res.customers.length === 1) {
        applyMatchedCustomer(res.customers[0]);
      }
    } catch {
      // ignore transient or aborted lookup errors
    } finally {
      if (!signal?.aborted) {
        setLookupLoading(false);
      }
    }
  };

  // Auto-lookup by phone number once >= 4 digits are typed
  useEffect(() => {
    const digits = phoneInput.replace(/\D/g, '');
    const tail10 = digits.length >= 10 ? digits.slice(-10) : digits;

    // Clear stale matchedCustomer if the user changed the number to something else
    if (matchedCustomer) {
      const matchedDigits = (matchedCustomer.contacts || [])
        .map((c: any) => String(c.phoneNormalized || c.phone || '').replace(/\D/g, '').slice(-10))
        .filter(Boolean);
      const stillMatches =
        tail10.length >= 4 &&
        matchedDigits.some((md: string) => md.includes(tail10) || tail10.includes(md));
      if (!stillMatches) {
        setMatchedCustomer(null);
        setSelectedAssetId('');
      }
    }

    if (digits.length < 4) {
      setLookupResult(null);
      return;
    }
    const controller = new AbortController();
    const timer = setTimeout(() => {
      runPhoneLookup(phoneInput, controller.signal);
    }, 250);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [phoneInput]);

  function syncAssetFields(asset: any | null) {
    if (!asset) {
      setRegNumber('');
      setAssetMake('');
      setAssetModel('');
      setPropertyAddress('');
      return;
    }
    const normReg = asset.registrationNumber ? normalizeVehicleReg(asset.registrationNumber) : '';
    setRegNumber(normReg);
    setAssetMake(asset.make || '');
    setAssetModel(asset.model || '');
    setPropertyAddress(asset.propertyAddress || '');
    setIntakeAttrs((prev) => ({
      ...prev,
      ...(normReg && intakeSchemaKeys.has('registrationNumber') ? { registrationNumber: normReg } : {}),
      ...(asset.make && intakeSchemaKeys.has('make') ? { make: asset.make } : {}),
      ...(asset.model && intakeSchemaKeys.has('model') ? { model: asset.model } : {}),
      ...(asset.propertyAddress && intakeSchemaKeys.has('propertyAddress')
        ? { propertyAddress: asset.propertyAddress }
        : {}),
      ...(asset.propertyAddress && intakeSchemaKeys.has('riskAddress')
        ? { riskAddress: asset.propertyAddress }
        : {}),
    }));
  }

  function applyMatchedCustomer(c: any) {
    setMatchedCustomer(c);
    setFullName(c.fullName || '');
    const primaryContact = (c.contacts || []).find((ct: any) => ct.isPrimary) || c.contacts?.[0];
    if (primaryContact?.email) setEmail(primaryContact.email);
    const primaryAddr = (c.addresses || []).find((a: any) => a.isPrimary) || c.addresses?.[0];
    if (primaryAddr?.line1) setAddressLine1(primaryAddr.line1);
    if (primaryAddr?.city) setCity(primaryAddr.city);
    if (c.dobSelfMasked || c.dobSelf) setDobSelf(String(c.dobSelfMasked || c.dobSelf).slice(0, 10));
    if (c.assets?.[0]?.id) {
      setSelectedAssetId(c.assets[0].id);
      syncAssetFields(c.assets[0]);
    } else {
      setSelectedAssetId('');
      syncAssetFields(null);
    }
    notch.info('Customer Matched', `${c.fullName} (${c.customerCode}) details auto-loaded`);
  }

  function clearMatchedCustomer() {
    setMatchedCustomer(null);
    setSelectedAssetId('');
    syncAssetFields(null);
    setFullName('');
    setEmail('');
    setPan('');
    setDobSelf('');
    setAddressLine1('');
    setCity('');
  }

  // Restore server-side draft when switching lead in Queue mode
  useEffect(() => {
    if (!activeLead) return;
    apiRequest<any>(`/telecalling/draft?leadId=${activeLead.id}`)
      .then((draft) => {
        if (draft?.payload) {
          setOutcome(draft.payload.outcome || 'INTERESTED');
          setNotes(draft.payload.notes || '');
          setNextFollowUpAt(draft.payload.nextFollowUpAt || '');
          setDynamicAttrs(draft.payload.dynamicAttrs || activeLead.requirementAttributes || {});
          setDraftSavedAt(draft.updatedAt);
        } else {
          setNotes(activeLead.requirementSummary || '');
          setDynamicAttrs(activeLead.requirementAttributes || {});
          setDraftSavedAt(null);
        }
      })
      .catch(() => undefined);
  }, [activeLead?.id]);

  const saveDraftMut = useMutation({
    mutationFn: () =>
      apiRequest('/telecalling/draft', {
        method: 'PUT',
        body: JSON.stringify({
          leadId: activeLead?.id || null,
          customerId: activeLead?.customerId || null,
          payload: { outcome, notes, nextFollowUpAt, dynamicAttrs },
        }),
      }),
    onSuccess: (res: any) => {
      setDraftSavedAt(res?.updatedAt || new Date().toISOString());
      notch.success('Draft Saved', 'Telecalling draft saved securely');
    },
  });

  const logCallMut = useMutation({
    mutationFn: () =>
      apiRequest('/telecalling/call-logs', {
        method: 'POST',
        body: JSON.stringify({
          leadId: activeLead?.id || null,
          customerId: activeLead?.customerId || null,
          phoneDialed: activeLead?.prospectPhone,
          outcome,
          notes,
          nextFollowUpAt: nextFollowUpAt || null,
        }),
      }),
    onSuccess: () => {
      notch.success('Call Logged', `Recorded ${outcome.replace(/_/g, ' ')} for ${activeLead?.prospectName}`);
      qc.invalidateQueries({ queryKey: ['telecalling-queue'] });
      qc.invalidateQueries({ queryKey: ['leads'] });
      qc.invalidateQueries({ queryKey: ['tasks'] });
    },
  });

  const completeEntryMut = useMutation({
    mutationFn: async (openCaseAfter: boolean) => {
      const errs: Record<string, string> = {};
      if (!isValidPhoneIN(phoneInput)) errs.phone = 'Enter a valid 10-digit Indian mobile number';
      if (fullName.trim().length < 2) errs.fullName = 'Full name is required (min 2 chars)';
      if (email && !isValidEmail(email)) errs.email = 'Enter a valid email address';
      if (pan && !isValidPan(pan)) errs.pan = 'PAN must be 10 chars (e.g. ABCDE1234F)';
      if (Object.keys(errs).length > 0) {
        setFieldErrors(errs);
        throw new Error(Object.values(errs)[0]);
      }
      setFieldErrors({});

      const normPhone = normalizePhoneIN(phoneInput);
      const effectiveRegRaw = regNumber || String(intakeAttrs.registrationNumber || '');
      const effectiveReg = effectiveRegRaw ? normalizeVehicleReg(effectiveRegRaw) : null;
      const effectiveMake = (assetMake || String(intakeAttrs.make || '')).trim() || null;
      const effectiveModel = (assetModel || String(intakeAttrs.model || '')).trim() || null;
      const effectivePropertyAddress =
        (propertyAddress || String(intakeAttrs.propertyAddress || intakeAttrs.riskAddress || '')).trim() ||
        null;
      const syncedRequirementAttrs = {
        ...intakeAttrs,
        ...(effectiveReg && intakeSchemaKeys.has('registrationNumber')
          ? { registrationNumber: effectiveReg }
          : {}),
      };

      const data = await apiRequest<any>('/telecalling/complete-entry', {
        method: 'POST',
        body: JSON.stringify({
          phone: normPhone,
          customerId: matchedCustomer?.id || null,
          fullName: fullName.trim(),
          email: email ? normalizeEmail(email) : null,
          pan: pan ? normalizePan(pan) : null,
          dobSelf: dobSelf || null,
          addressLine1: addressLine1.trim() || null,
          city: city.trim() || null,
          referralAgentId: referralAgentId || null,
          productCategoryCode,
          priority,
          source: referralAgentId ? 'AGENT_REFERRAL' : matchedCustomer ? 'EXISTING_CUSTOMER' : 'TELEPHONE',
          assetId: selectedAssetId || null,
          assetType:
            assetInputKind === 'VEHICLE'
              ? 'VEHICLE'
              : assetInputKind === 'PROPERTY'
              ? 'PROPERTY'
              : 'OTHER',
          registrationNumber: effectiveReg,
          make: effectiveMake,
          model: effectiveModel,
          propertyAddress: effectivePropertyAddress,
          requirementSummary: intakeSummary.trim() || null,
          requirementAttributes: syncedRequirementAttrs,
          outcome: intakeOutcome,
          notes: intakeNotes.trim() || null,
          nextFollowUpAt: intakeFollowUpAt || null,
        }),
      });
      return { data, openCaseAfter };
    },
    onSuccess: ({ data, openCaseAfter }) => {
      notch.success(
        'Complete Entry Saved',
        `Case ${data.insuranceCase.caseNumber} & Customer ${data.customer.customerCode} created`,
      );
      qc.invalidateQueries({ queryKey: ['telecalling-queue'] });
      qc.invalidateQueries({ queryKey: ['cases'] });
      qc.invalidateQueries({ queryKey: ['customers'] });
      qc.invalidateQueries({ queryKey: ['leads'] });
      qc.invalidateQueries({ queryKey: ['tasks'] });
      if (openCaseAfter && data?.insuranceCase?.id) {
        router.push(`/cases/${data.insuranceCase.id}`);
      } else {
        setPhoneInput('');
        clearMatchedCustomer();
        setRegNumber('');
        setAssetMake('');
        setAssetModel('');
        setPropertyAddress('');
        setIntakeSummary('');
        setIntakeAttrs({});
        setIntakeNotes('');
        setIntakeFollowUpAt('');
      }
    },
  });

  if (isLoading && !queueData) return <LoadingSkeleton rows={7} />;
  if (error) return <ErrorState message={(error as Error).message} />;

  return (
    <div className="space-y-4">
      <PageHeader
        title="Unified Telecalling & One-Page Intake Desk"
        subtitle="Enter a phone number to auto-load existing customer, vehicles, policies & cases, or work your calling queue"
        actions={
          <div className="inline-flex rounded-md border border-slate-200 bg-white p-0.5">
            <button
              type="button"
              onClick={() => setMode('intake')}
              className={`px-3 py-1.5 text-xs font-medium rounded ${
                mode === 'intake' ? 'bg-slate-900 text-white' : 'text-slate-600 hover:bg-slate-50'
              }`}
            >
              One-Page Quick Intake
            </button>
            <button
              type="button"
              onClick={() => setMode('queue')}
              className={`px-3 py-1.5 text-xs font-medium rounded ${
                mode === 'queue' ? 'bg-slate-900 text-white' : 'text-slate-600 hover:bg-slate-50'
              }`}
            >
              Calling Queue ({leads.length})
            </button>
          </div>
        }
      />

      {mode === 'intake' ? (
        <div className="bg-white border border-slate-200/90 rounded-xl shadow-[var(--ivy-shadow-card)] p-5 space-y-5">
          {/* Step 1: Phone Number Auto-Lookup */}
          <div className="bg-slate-50 border border-slate-200 rounded-md p-4 space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-end gap-3">
              <div className="flex-1">
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  1. Customer Mobile Number * (Auto-Lookup)
                </label>
                <div className="relative">
                  <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
                  <input
                    type="tel"
                    value={phoneInput}
                    onChange={(e) => setPhoneInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        runPhoneLookup(phoneInput);
                      }
                    }}
                    onBlur={() => {
                      if (phoneInput.trim()) setPhoneInput(normalizePhoneIN(phoneInput));
                    }}
                    placeholder="Type 4+ digits or 10-digit mobile (e.g. 9820012345) — existing details load automatically"
                    className={`w-full pl-9 pr-20 py-2 text-sm border rounded bg-white font-mono ${
                      fieldErrors.phone ? 'border-rose-400' : 'border-slate-300'
                    }`}
                  />
                  <button
                    type="button"
                    onClick={() => runPhoneLookup(phoneInput)}
                    disabled={phoneInput.replace(/\D/g, '').length < 4 || lookupLoading}
                    className="absolute right-1.5 top-1/2 -translate-y-1/2 px-2.5 py-1 text-xs font-medium bg-slate-900 text-white rounded-lg hover:bg-slate-800 disabled:opacity-40"
                  >
                    Lookup
                  </button>
                </div>
                {fieldErrors.phone && (
                  <p className="text-[11px] text-rose-600 mt-1">{fieldErrors.phone}</p>
                )}
              </div>
              {matchedCustomer && (
                <button
                  type="button"
                  onClick={clearMatchedCustomer}
                  className="px-3 py-2 text-xs font-medium border border-slate-300 bg-white text-slate-700 rounded hover:bg-slate-50 shrink-0"
                >
                  <UserPlus className="w-3.5 h-3.5 inline mr-1" />
                  New Customer Instead
                </button>
              )}
            </div>

            {lookupLoading && (
              <div className="text-xs text-slate-500">Searching existing customer records...</div>
            )}

            {!lookupLoading &&
              lookupResult &&
              lookupResult.customers.length === 0 &&
              lookupResult.openLeads.length === 0 &&
              phoneInput.replace(/\D/g, '').length >= 4 && (
                <div className="text-xs text-slate-500">
                  No existing customer or open lead matched this number — fill details below to create a new record.
                </div>
              )}

            {lookupResult && lookupResult.customers.length > 0 && (
              <div className="space-y-2">
                <div className="text-[11px] font-semibold uppercase tracking-wider text-emerald-700 flex items-center gap-1">
                  <UserCheck className="w-3.5 h-3.5" />
                  Existing Customer Found — No Re-Entry Needed
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                  {lookupResult.customers.map((c) => {
                    const isPicked = matchedCustomer?.id === c.id;
                    return (
                      <button
                        key={c.id}
                        type="button"
                        onClick={() => applyMatchedCustomer(c)}
                        className={`text-left p-3 rounded border text-xs transition-colors ${
                          isPicked
                            ? 'bg-emerald-50 border-emerald-400 ring-1 ring-emerald-300'
                            : 'bg-white border-slate-200 hover:bg-slate-50'
                        }`}
                      >
                        <div className="flex items-center justify-between">
                          <span className="font-semibold text-slate-900">{c.fullName}</span>
                          <span className="font-mono text-[11px] text-slate-500">{c.customerCode}</span>
                        </div>
                        <div className="text-[11px] text-slate-600 mt-1">
                          Assets: {c.assets?.length || 0} • Policies: {c.policies?.length || 0} • Cases:{' '}
                          {c.insuranceCases?.length || 0}
                          {c.panMasked ? ` • PAN: ${c.panMasked}` : ''}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </div>

          {/* Step 2: Customer Profile */}
          <div className="space-y-3">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500">
              2. Customer Details {matchedCustomer ? `(${matchedCustomer.customerCode})` : '(New Customer)'}
            </h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Full Name *</label>
                <input
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  placeholder="Insured full name"
                  className={`w-full px-3 py-1.5 text-sm border rounded ${
                    fieldErrors.fullName ? 'border-rose-400' : 'border-slate-300'
                  }`}
                />
                {fieldErrors.fullName && (
                  <p className="text-[11px] text-rose-600 mt-1">{fieldErrors.fullName}</p>
                )}
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Email</label>
                <input
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  onBlur={() => email && setEmail(normalizeEmail(email))}
                  placeholder="name@domain.com"
                  className={`w-full px-3 py-1.5 text-sm border rounded ${
                    fieldErrors.email ? 'border-rose-400' : 'border-slate-300'
                  }`}
                />
                {fieldErrors.email && (
                  <p className="text-[11px] text-rose-600 mt-1">{fieldErrors.email}</p>
                )}
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  PAN (Auto-Uppercase)
                </label>
                <input
                  value={pan}
                  onChange={(e) => setPan(normalizePan(e.target.value))}
                  placeholder={matchedCustomer?.panMasked || 'ABCDE1234F'}
                  disabled={Boolean(matchedCustomer?.panMasked)}
                  className={`w-full px-3 py-1.5 text-sm border rounded font-mono ${
                    fieldErrors.pan ? 'border-rose-400' : 'border-slate-300'
                  }`}
                />
                {fieldErrors.pan && (
                  <p className="text-[11px] text-rose-600 mt-1">{fieldErrors.pan}</p>
                )}
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Date of Birth</label>
                <input
                  type="date"
                  value={dobSelf}
                  onChange={(e) => setDobSelf(e.target.value)}
                  className="w-full px-3 py-1.5 text-sm border border-slate-300 rounded-lg"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block text-xs font-medium text-slate-700 mb-1">Address</label>
                <input
                  value={addressLine1}
                  onChange={(e) => setAddressLine1(e.target.value)}
                  placeholder="Street / Building / Locality"
                  className="w-full px-3 py-1.5 text-sm border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">City</label>
                <input
                  value={city}
                  onChange={(e) => setCity(e.target.value)}
                  placeholder="Mumbai"
                  className="w-full px-3 py-1.5 text-sm border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Referral Agent</label>
                <Select
                  value={referralAgentId}
                  onChange={(e) => setReferralAgentId(e.target.value)}
                  size="md"
                >
                  <option value="">Direct / Walk-in</option>
                  {referralAgents.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.fullName} ({a.agentCode})
                    </option>
                  ))}
                </Select>
              </div>
            </div>
          </div>

          {/* Step 3: Insurance Category, Asset & Dynamic Requirements */}
          <div className="space-y-3 pt-3 border-t border-slate-200">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500">
              3. Insurance Category, Asset & Requirements
            </h3>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Insurance Category *
                </label>
                <Select
                  value={productCategoryCode}
                  onChange={(e) => {
                    setProductCategoryCode(e.target.value);
                    setIntakeAttrs({});
                    setRegNumber('');
                    setAssetMake('');
                    setAssetModel('');
                    setPropertyAddress('');
                  }}
                  size="md"
                >
                  {categories.map((c) => (
                    <option key={c.code} value={c.code}>
                      {c.name}
                    </option>
                  ))}
                </Select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Priority</label>
                <Select
                  value={priority}
                  onChange={(e) => setPriority(e.target.value as any)}
                  size="md"
                >
                  <option value="LOW">Low</option>
                  <option value="MEDIUM">Medium</option>
                  <option value="HIGH">High</option>
                  <option value="URGENT">Urgent</option>
                </Select>
              </div>
              {matchedCustomer?.assets?.length > 0 && (
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Auto-Fetched Customer Asset
                  </label>
                  <Select
                    value={selectedAssetId}
                    onChange={(e) => {
                      const nextId = e.target.value;
                      setSelectedAssetId(nextId);
                      const picked = (matchedCustomer.assets || []).find((a: any) => a.id === nextId) || null;
                      syncAssetFields(picked);
                    }}
                    size="md"
                    className="border-emerald-300 bg-emerald-50/40"
                  >
                    <option value="">+ Add New Asset Below</option>
                    {matchedCustomer.assets.map((a: any) => (
                      <option key={a.id} value={a.id}>
                        {a.displayName}{' '}
                        {a.registrationNumber ? `(${normalizeVehicleReg(a.registrationNumber)})` : ''}
                      </option>
                    ))}
                  </Select>
                </div>
              )}
            </div>

            {selectedAssetId &&
              (() => {
                const pickedAsset = (matchedCustomer?.assets || []).find((a: any) => a.id === selectedAssetId);
                if (!pickedAsset) return null;
                return (
                  <div className="bg-emerald-50/60 border border-emerald-200 rounded p-3 flex flex-wrap items-center justify-between gap-3 text-xs">
                    <div className="space-y-0.5">
                      <div className="font-semibold text-emerald-900">
                        Auto-Loaded {pickedAsset.assetType} Details: {pickedAsset.displayName}
                      </div>
                      <div className="text-emerald-800 font-mono">
                        {pickedAsset.registrationNumber && (
                          <span>Reg #: {normalizeVehicleReg(pickedAsset.registrationNumber)} • </span>
                        )}
                        {pickedAsset.make && <span>Make: {pickedAsset.make} • </span>}
                        {pickedAsset.model && <span>Model: {pickedAsset.model} • </span>}
                        {pickedAsset.propertyAddress && <span>Location: {pickedAsset.propertyAddress}</span>}
                      </div>
                    </div>
                    <span className="px-2 py-0.5 rounded bg-white border border-emerald-200 text-emerald-700 font-mono">
                      {pickedAsset.assetCode || 'LINKED'}
                    </span>
                  </div>
                );
              })()}

            {!selectedAssetId && showFallbackVehicleBox && (
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 bg-slate-50 p-3 rounded border border-slate-200">
                {showFallbackReg && (
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Vehicle Reg # (Normalized)
                    </label>
                    <input
                      value={regNumber}
                      onChange={(e) => setRegNumber(normalizeVehicleReg(e.target.value))}
                      placeholder="MH12AB1234"
                      className="w-full px-2.5 py-1.5 text-sm border border-slate-300 rounded-lg bg-white font-mono"
                    />
                  </div>
                )}
                {showFallbackMake && (
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Make</label>
                    <input
                      value={assetMake}
                      onChange={(e) => setAssetMake(e.target.value)}
                      placeholder="Maruti / Tata / Honda"
                      className="w-full px-2.5 py-1.5 text-sm border border-slate-300 rounded-lg bg-white"
                    />
                  </div>
                )}
                {showFallbackModel && (
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Model</label>
                    <input
                      value={assetModel}
                      onChange={(e) => setAssetModel(e.target.value)}
                      placeholder="Swift / Nexon"
                      className="w-full px-2.5 py-1.5 text-sm border border-slate-300 rounded-lg bg-white"
                    />
                  </div>
                )}
              </div>
            )}

            {!selectedAssetId && showFallbackPropertyBox && (
              <div className="bg-slate-50 p-3 rounded border border-slate-200">
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Property / Risk Location
                </label>
                <input
                  value={propertyAddress}
                  onChange={(e) => setPropertyAddress(e.target.value)}
                  placeholder="Building, street, city & risk occupancy location"
                  className="w-full px-2.5 py-1.5 text-sm border border-slate-300 rounded-lg bg-white"
                />
              </div>
            )}

            {intakeSchemaFields.length > 0 && (
              <DynamicFormRenderer
                fields={intakeSchemaFields}
                values={intakeAttrs}
                onChange={setIntakeAttrs}
              />
            )}
          </div>

          {/* Step 4: Call Outcome & Follow-Up */}
          <div className="space-y-3 pt-3 border-t border-slate-200">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500">
              4. Call Outcome & Next Action
            </h3>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Call Outcome *</label>
                <Select
                  value={intakeOutcome}
                  onChange={(e) => setIntakeOutcome(e.target.value)}
                  size="md"
                >
                  {CALL_OUTCOMES.map((o) => (
                    <option key={o} value={o}>
                      {o.replace(/_/g, ' ')}
                    </option>
                  ))}
                </Select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Next Follow-up Date/Time
                </label>
                <input
                  type="datetime-local"
                  value={intakeFollowUpAt}
                  onChange={(e) => setIntakeFollowUpAt(e.target.value)}
                  className="w-full px-3 py-1.5 text-sm border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Requirement Summary
                </label>
                <input
                  value={intakeSummary}
                  onChange={(e) => setIntakeSummary(e.target.value)}
                  placeholder="Zero-dep comprehensive + RSA"
                  className="w-full px-3 py-1.5 text-sm border border-slate-300 rounded-lg"
                />
              </div>
              <div className="sm:col-span-3">
                <label className="block text-xs font-medium text-slate-700 mb-1">Call Notes</label>
                <textarea
                  value={intakeNotes}
                  onChange={(e) => setIntakeNotes(e.target.value)}
                  rows={2}
                  placeholder="Record discussion notes, previous insurer, NCB %, or requested quotes..."
                  className="w-full px-3 py-1.5 text-sm border border-slate-300 rounded-lg"
                />
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-slate-200">
            <span className="text-[11px] text-slate-500">
              Creates/links Customer, Asset, Lead, Insurance Case (`INS-2026-...`), Call Log & Follow-up Task atomically.
            </span>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => completeEntryMut.mutate(false)}
                disabled={completeEntryMut.isPending}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium border border-slate-300 bg-white text-slate-800 rounded hover:bg-slate-50"
              >
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                {completeEntryMut.isPending ? 'Saving...' : 'Save Complete Entry'}
              </button>
              <button
                type="button"
                onClick={() => completeEntryMut.mutate(true)}
                disabled={completeEntryMut.isPending}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium bg-blue-700 text-white rounded-lg hover:bg-blue-800"
              >
                <Sparkles className="w-3.5 h-3.5" />
                Save & Open Case 360
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          {/* Left Queue */}
          <div className="lg:col-span-4 bg-white border border-slate-200/90 rounded-xl shadow-[var(--ivy-shadow-card)] overflow-hidden flex flex-col max-h-[75vh]">
            <div className="px-4 py-2.5 bg-slate-50 border-b border-slate-200 space-y-2">
              <div className="text-xs font-semibold text-slate-700">
                Active Calling Queue ({leads.length})
              </div>
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-2" />
                <input
                  value={queueSearch}
                  onChange={(e) => setQueueSearch(e.target.value)}
                  placeholder="Search queue by phone, name, lead #..."
                  className="w-full pl-8 pr-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-lg"
                />
              </div>
            </div>
            <div className="divide-y divide-slate-100 overflow-y-auto">
              {(() => {
                const qText = queueSearch.trim().toLowerCase();
                const qDigits = qText.replace(/\D/g, '');
                const qTail = qDigits.length >= 10 ? qDigits.slice(-10) : qDigits;
                const filteredQueue = !qText
                  ? leads
                  : leads.filter((l) => {
                      const pDigits = String(l.prospectPhone || '').replace(/\D/g, '');
                      return (
                        String(l.prospectName || '').toLowerCase().includes(qText) ||
                        String(l.leadNumber || '').toLowerCase().includes(qText) ||
                        String(l.productCategoryCode || '').toLowerCase().includes(qText) ||
                        String(l.prospectPhone || '').toLowerCase().includes(qText) ||
                        (qTail.length >= 3 && pDigits.includes(qTail))
                      );
                    });
                if (filteredQueue.length === 0) {
                  return (
                    <div className="p-6 text-center text-xs text-slate-500">
                      {leads.length === 0
                        ? 'No open leads in queue. Use One-Page Quick Intake above.'
                        : 'No queue leads match your search.'}
                    </div>
                  );
                }
                return filteredQueue.map((lead) => {
                  const isSelected = activeLead?.id === lead.id;
                  return (
                    <button
                      key={lead.id}
                      type="button"
                      onClick={() => setSelectedLead(lead)}
                      className={`w-full text-left px-4 py-3 hover:bg-slate-50 transition-colors ${
                        isSelected ? 'bg-blue-50/70 border-l-4 border-l-blue-700' : ''
                      }`}
                    >
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-mono text-slate-500">{lead.leadNumber}</span>
                        <StatusBadge status={lead.priority} />
                      </div>
                      <div className="text-sm font-semibold text-slate-900 mt-0.5">
                        {lead.prospectName}
                      </div>
                      <div className="text-xs text-slate-600 font-mono">{lead.prospectPhone}</div>
                      <div className="flex items-center justify-between mt-1.5 text-[11px] text-slate-500">
                        <span>{lead.productCategoryCode}</span>
                        <StatusBadge status={lead.stage} />
                      </div>
                    </button>
                  );
                });
              })()}
            </div>
          </div>

          {/* Right Active Call Panel */}
          <div className="lg:col-span-8 bg-white border border-slate-200/90 rounded-xl shadow-[var(--ivy-shadow-card)] p-5 space-y-5">
            {!activeLead ? (
              <div className="text-sm text-slate-500 py-12 text-center">
                Select a lead from the calling queue to begin telecalling.
              </div>
            ) : (
              <>
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-3 border-b border-slate-200">
                  <div>
                    <div className="flex items-center gap-2">
                      <h2 className="text-base font-semibold text-slate-900">
                        {activeLead.prospectName}
                      </h2>
                      <StatusBadge status={activeLead.stage} />
                    </div>
                    <div className="text-xs text-slate-600 mt-0.5 font-mono">
                      {activeLead.prospectPhone} • {activeLead.leadNumber} •{' '}
                      {activeCategory?.name || activeLead.productCategoryCode}
                    </div>
                  </div>
                  <div className="text-xs text-slate-500">
                    {draftSavedAt ? `Draft saved ${formatDateIST(draftSavedAt)}` : 'Server draft ready'}
                  </div>
                </div>

                {schemaFields.length > 0 && (
                  <div>
                    <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500 mb-2">
                      {activeCategory?.name} Requirement Fields
                    </h3>
                    <DynamicFormRenderer
                      fields={schemaFields.slice(0, 6)}
                      values={dynamicAttrs}
                      onChange={setDynamicAttrs}
                    />
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 border-t border-slate-100">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Call Outcome *
                    </label>
                    <Select
                      value={outcome}
                      onChange={(e) => setOutcome(e.target.value)}
                      size="md"
                    >
                      {CALL_OUTCOMES.map((o) => (
                        <option key={o} value={o}>
                          {o.replace(/_/g, ' ')}
                        </option>
                      ))}
                    </Select>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Schedule Next Follow-up
                    </label>
                    <input
                      type="datetime-local"
                      value={nextFollowUpAt}
                      onChange={(e) => setNextFollowUpAt(e.target.value)}
                      className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Discussion Notes & Coverage Requirements
                    </label>
                    <textarea
                      value={notes}
                      onChange={(e) => setNotes(e.target.value)}
                      rows={3}
                      placeholder="Record customer asset details, coverage expectations, and remarks..."
                      className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                    />
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-200">
                  <div className="text-[11px] text-slate-500">
                    Manual call logging active (no telephony integration configured).
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => saveDraftMut.mutate()}
                      disabled={saveDraftMut.isPending}
                      className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium border border-slate-300 text-slate-700 rounded hover:bg-slate-50"
                    >
                      <Save className="w-3.5 h-3.5" />
                      Save Draft
                    </button>
                    <button
                      type="button"
                      onClick={() => logCallMut.mutate()}
                      disabled={logCallMut.isPending}
                      className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium bg-blue-700 text-white rounded-lg hover:bg-blue-800"
                    >
                      <PhoneCall className="w-3.5 h-3.5" />
                      {logCallMut.isPending ? 'Logging...' : 'Log Call & Update Lead'}
                    </button>
                  </div>
                </div>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
