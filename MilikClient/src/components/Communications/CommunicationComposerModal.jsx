import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  FaCheckCircle,
  FaChevronDown,
  FaChevronLeft,
  FaChevronRight,
  FaEnvelope,
  FaExclamationTriangle,
  FaHistory,
  FaLock,
  FaPaperPlane,
  FaPhone,
  FaRegEnvelope,
  FaSms,
  FaSyncAlt,
  FaTimes,
  FaVial,
} from 'react-icons/fa';
import { toast } from 'react-toastify';
import {
  getCommunicationTemplates,
  getSmsLogs,
  previewCommunicationMessage,
  sendCommunicationMessage,
  sendTestSms,
} from '../../redux/apiCalls';
import StatusBadge from '../common/StatusBadge';
import { MAX_RECIPIENTS_PER_SEND, RECIPIENT_LIMIT_MESSAGE } from './sendLimits';
import { countSmsInfo, smsSegmentProgress } from '../../utils/smsSegments';

// ─── helpers ────────────────────────────────────────────────────────────────

const channelMeta = {
  sms:   { label: 'SMS',   Icon: FaSms },
  email: { label: 'Email', Icon: FaRegEnvelope },
};

const RECIPIENT_STATUS_MAP = {
  ready:   'border-emerald-200 bg-emerald-50 text-emerald-700',
  sent:    'border-emerald-200 bg-emerald-50 text-emerald-700',
  blocked: 'border-red-200 bg-red-50 text-red-700',
  failed:  'border-red-200 bg-red-50 text-red-700',
};

const fmtDateTime = (value) => {
  if (!value) return '—';
  return new Date(value).toLocaleString('en-KE', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
};

const truncate = (text = '', max = 80) =>
  String(text || '').length > max ? String(text).slice(0, max) + '…' : String(text || '');

const contextLabel = (ctx = '') =>
  String(ctx || '').replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase()) || '—';

const emptyChannels = {
  sms:   { templates: [], profileStatus: null },
  email: { templates: [], profileStatus: null },
};

// ─── component ────────────────────────────────────────────────────────────────

const CommunicationComposerModal = ({
  open,
  onClose,
  businessId,
  contextType,
  recordIds = [],
  title = 'Send Communication',
  subtitle = '',
  allowedChannels = ['sms', 'email'],
  defaultChannel = 'sms',
  onSent,
}) => {
  const normalizedIds = useMemo(
    () =>
      Array.from(
        new Set(
          (Array.isArray(recordIds) ? recordIds : [])
            .map((id) => String(id || '').trim())
            .filter(Boolean)
        )
      ),
    [recordIds]
  );

  const [activeTab,           setActiveTab]           = useState('compose');
  const [loadingTemplates,    setLoadingTemplates]    = useState(false);
  const [previewLoading,      setPreviewLoading]      = useState(false);
  const [sending,             setSending]             = useState(false);
  const [channels,            setChannels]            = useState(emptyChannels);
  const [activeChannel,       setActiveChannel]       = useState(defaultChannel);
  const [selectedTemplateKey, setSelectedTemplateKey] = useState('');
  const [customBody,          setCustomBody]          = useState('');
  const [preview,             setPreview]             = useState(null);
  const [expandedPreviewId,   setExpandedPreviewId]   = useState(null);
  const [sampleIndex,         setSampleIndex]         = useState(0);

  const [testPhone,     setTestPhone]     = useState('');
  const [testMessage,   setTestMessage]   = useState('');
  const [testSending,   setTestSending]   = useState(false);
  const [showTestPanel, setShowTestPanel] = useState(false);

  const [historyLogs,    setHistoryLogs]    = useState([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyFilter,  setHistoryFilter]  = useState('all');

  const prevPreviewKey = useRef('');
  // what was last sent (channel/template/recipients/text): Send stays off until one of them changes,
  // so a second click can't message everyone again or queue a second background job
  const [sentKey, setSentKey] = useState('');
  const currentSendKey = `${activeChannel}::${selectedTemplateKey}::${normalizedIds.join(',')}::${customBody}`;

  useEffect(() => {
    if (!open) return;
    setActiveTab('compose');
    setSentKey(''); // a fresh opening may send again
    setActiveChannel(defaultChannel);
    setSelectedTemplateKey('');
    setCustomBody('');
    setPreview(null);
    setExpandedPreviewId(null);
    setSampleIndex(0);
    setShowTestPanel(false);
    // The component instance survives a close/reopen (the parent keeps it mounted and this just
    // toggles what it renders), but this ref does not get a fresh closure each time — without
    // resetting it here, reopening on the exact same channel/template/recipients combo as last
    // time makes the preview-trigger effect below think "already fetched this" and skip silently,
    // leaving `preview` stuck at the null we just set above until a full page reload.
    prevPreviewKey.current = '';
  }, [open, defaultChannel]);

  useEffect(() => {
    if (!open || !businessId || !contextType) return;
    let mounted = true;
    (async () => {
      try {
        setLoadingTemplates(true);
        const res = await getCommunicationTemplates({ business: businessId, contextType });
        if (!mounted) return;
        setChannels(res?.channels || emptyChannels);
        const preferred = allowedChannels.includes(defaultChannel) ? defaultChannel : allowedChannels[0] || defaultChannel;
        setActiveChannel(preferred);
      } catch (err) {
        if (mounted) toast.error(err?.response?.data?.message || err?.message || 'Failed to load templates.');
      } finally {
        if (mounted) setLoadingTemplates(false);
      }
    })();
    return () => { mounted = false; };
    // joined: parents pass a fresh inline array each render, which refetched templates and reset the channel
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, businessId, contextType, allowedChannels.join(','), defaultChannel]);

  const templatesForChannel = useMemo(() => channels?.[activeChannel]?.templates || [], [channels, activeChannel]);
  const profileStatus = channels?.[activeChannel]?.profileStatus || null;

  useEffect(() => {
    if (!templatesForChannel.length) {
      setSelectedTemplateKey('');
      setCustomBody('');
      setPreview(null);
      return;
    }
    const exists = templatesForChannel.some((t) => t.key === selectedTemplateKey);
    if (!exists) setSelectedTemplateKey(templatesForChannel[0].key);
  }, [templatesForChannel, selectedTemplateKey]);

  useEffect(() => {
    const tpl = templatesForChannel.find((t) => t.key === selectedTemplateKey);
    if (tpl) setCustomBody(tpl.messageBody || tpl.body || '');
  }, [selectedTemplateKey]);

  const smsInfo = useMemo(() => countSmsInfo(customBody), [customBody]);

  // The real reason recipients are blocked varies by context (missing contact detail vs. a
  // template needing per-record data this context can't supply, e.g. receipt placeholders with
  // no receipt) — computed from the actual preview instead of a one-size-fits-all guess, so this
  // never tells someone "missing phone number" when every listed recipient has a valid phone.
  const blockedSummary = useMemo(() => {
    const blocked = (preview?.previews || []).filter((p) => !p.canSend);
    if (!blocked.length) return '';
    const missingContact = blocked.filter((p) => !(activeChannel === 'sms' ? p.recipientPhone : p.recipientEmail)).length;
    const missingPlaceholder = blocked.filter((p) => p.missingPlaceholders?.length > 0).length;
    const otherReasons = new Set(
      blocked
        .filter((p) => (activeChannel === 'sms' ? p.recipientPhone : p.recipientEmail) && !(p.missingPlaceholders?.length > 0) && p.reason)
        .map((p) => p.reason)
    );
    const parts = [];
    if (missingContact > 0) parts.push(`${missingContact} missing ${activeChannel === 'sms' ? 'phone number' : 'email address'}`);
    if (missingPlaceholder > 0) parts.push(`${missingPlaceholder} missing data this template needs`);
    parts.push(...otherReasons);
    return parts.length ? `${parts.join(' · ')}.` : 'See recipient details below for why.';
  }, [preview, activeChannel]);

  const handlePreview = async (body = customBody) => {
    if (!businessId || !contextType || !activeChannel || !selectedTemplateKey) {
      toast.warning('Choose a template first.');
      return;
    }
    if (!normalizedIds.length) {
      toast.warning('Select at least one record before previewing.');
      return;
    }
    if (normalizedIds.length > MAX_RECIPIENTS_PER_SEND) {
      setPreview(null);
      toast.error(RECIPIENT_LIMIT_MESSAGE);
      return;
    }
    try {
      setPreviewLoading(true);
      const res = await previewCommunicationMessage({
        business: businessId,
        contextType,
        channel: activeChannel,
        templateKey: selectedTemplateKey,
        recordIds: normalizedIds,
        customBody: body || undefined,
      });
      setPreview(res);
    } catch (err) {
      setPreview(null);
      toast.error(err?.response?.data?.message || err?.message || 'Failed to load preview.');
    } finally {
      setPreviewLoading(false);
    }
  };

  useEffect(() => {
    if (!open || !selectedTemplateKey) return;
    const key = `${activeChannel}::${selectedTemplateKey}::${normalizedIds.join(',')}`;
    if (prevPreviewKey.current === key) return;
    prevPreviewKey.current = key;
    // this runs in the same commit that loads the new template's body into customBody, so the
    // customBody state here is still the previous template's — preview the new template's own text
    const tpl = templatesForChannel.find((t) => t.key === selectedTemplateKey);
    handlePreview(tpl ? (tpl.messageBody || tpl.body || '') : customBody);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, selectedTemplateKey, activeChannel]);

  const handleSend = async () => {
    if (!selectedTemplateKey) { toast.warning('Choose a template first.'); return; }
    if (normalizedIds.length > MAX_RECIPIENTS_PER_SEND) { toast.error(RECIPIENT_LIMIT_MESSAGE); return; }
    try {
      setSending(true);
      const attemptKey = currentSendKey;
      const res = await sendCommunicationMessage({
        business: businessId,
        contextType,
        channel: activeChannel,
        templateKey: selectedTemplateKey,
        recordIds: normalizedIds,
        customBody: customBody || undefined,
      });
      // 202 = queued for background delivery (bulk sends > 10 recipients)
      setSentKey(attemptKey);
      if (res?.queued) {
        toast.success(`${res.message || `Sending to ${res.count} recipients in the background.`} Check the communication log for delivery status.`);
        if (typeof onSent === 'function') onSent(res);
        return;
      }
      setPreview(res);
      const sent   = Number(res?.summary?.sentCount   || 0);
      const failed = Number(res?.summary?.failedCount || 0);
      if (sent > 0 && failed === 0) toast.success(`${sent} ${channelMeta[activeChannel]?.label || 'message'}${sent !== 1 ? 's' : ''} sent.`);
      else if (sent > 0) toast.warn(`${sent} sent, ${failed} failed.`);
      else {
        const firstError = Array.isArray(res?.results)
          ? res.results.find((r) => r.status === 'failed')?.message
          : null;
        toast.error(firstError ? `Send failed: ${firstError}` : 'No messages were sent.');
      }
      if (typeof onSent === 'function') onSent(res);
    } catch (err) {
      toast.error(err?.response?.data?.message || err?.message || 'Failed to send.');
    } finally {
      setSending(false);
    }
  };

  const handleTestSms = async () => {
    if (!testPhone.trim()) { toast.warning('Enter a phone number for the test SMS.'); return; }
    setTestSending(true);
    try {
      const res = await sendTestSms({
        business: businessId,
        phone:    testPhone.trim(),
        message:  testMessage.trim() || undefined,
      });
      toast.success(`Test SMS sent to ${res.to}${res.messageId ? ` (ID: ${res.messageId})` : ''}.`);
      setTestPhone('');
      setTestMessage('');
      setShowTestPanel(false);
    } catch (err) {
      toast.error(err?.response?.data?.message || err?.message || 'Test SMS failed.');
    } finally {
      setTestSending(false);
    }
  };

  const loadHistory = async () => {
    if (!businessId) return;
    setHistoryLoading(true);
    try {
      const res = await getSmsLogs(businessId, {
        limit:   50,
        channel: historyFilter !== 'all' ? historyFilter : undefined,
      });
      setHistoryLogs(res?.logs || []);
    } catch {
      setHistoryLogs([]);
    } finally {
      setHistoryLoading(false);
    }
  };

  useEffect(() => {
    if (open && activeTab === 'history') loadHistory();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, activeTab, historyFilter]);

  if (!open) return null;

  const sendableCount  = Number(preview?.summary?.sendableCount  || 0);
  const blockedCount   = Number(preview?.summary?.blockedCount   || 0);
  const sentCount      = preview?.summary?.sentCount;
  const hasSendResults = sentCount !== undefined;
  const previews       = preview?.previews || [];
  const overLimit       = normalizedIds.length > MAX_RECIPIENTS_PER_SEND;
  const multiChannel    = allowedChannels.filter((c) => ['sms', 'email'].includes(c)).length > 1;

  return (
    <div className="fixed inset-0 z-[120] flex items-center justify-center bg-black/60 p-3 backdrop-blur-sm" onClick={onClose}>
      <div
        onClick={(e) => e.stopPropagation()}
        className="flex max-h-[92vh] w-full max-w-5xl flex-col overflow-hidden border border-slate-200 bg-white shadow-2xl"
      >
        {/* ── HEADER ── */}
        <div className="flex items-center justify-between gap-3 border-b border-slate-200 bg-[#0B3B2E] px-4 py-3 text-white">
          <h2 className="truncate text-sm font-extrabold uppercase tracking-wide">{title}</h2>
          <div className="flex shrink-0 items-center gap-3">
            <div className="flex items-center gap-0.5 bg-white/10 p-0.5">
              {['compose', 'history'].map((tab) => (
                <button
                  key={tab}
                  type="button"
                  onClick={() => setActiveTab(tab)}
                  className={`flex items-center gap-1 px-2.5 py-1 text-[10px] font-bold uppercase tracking-wide transition ${
                    activeTab === tab ? 'bg-white text-[#0B3B2E]' : 'text-white/70 hover:text-white'
                  }`}
                >
                  {tab === 'history' && <FaHistory size={9} />}
                  {tab}
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={onClose}
              disabled={sending}
              className="p-1 text-white/80 hover:bg-white/10 hover:text-white disabled:opacity-50"
            >
              <FaTimes size={13} />
            </button>
          </div>
        </div>

        {/* ── META STRIP ── */}
        <div className="border-b border-slate-200 bg-slate-50 px-4 py-2 text-[11px] text-slate-500">
          {subtitle || 'Compose, preview, and send to the selected records.'}{' '}
          <span className="font-bold text-slate-700">
            {normalizedIds.length} recipient{normalizedIds.length !== 1 ? 's' : ''}
          </span>
        </div>

        {/* ══ COMPOSE TAB ══ */}
        {activeTab === 'compose' && (
          <div className="grid min-h-0 flex-1 grid-cols-1 overflow-hidden lg:grid-cols-[260px_1fr]">

            {/* ── LEFT PANEL ── */}
            <div className="flex flex-col overflow-y-auto border-r border-slate-200">

              {/* channel selector — only when there's an actual choice to make */}
              {multiChannel && (
                <div className="flex border-b border-slate-200">
                  {allowedChannels.filter((c) => ['sms', 'email'].includes(c)).map((ch) => {
                    const meta = channelMeta[ch];
                    const Icon = meta?.Icon;
                    const hasTemplates = (channels?.[ch]?.templates || []).length > 0;
                    const active = activeChannel === ch;
                    return (
                      <button
                        key={ch}
                        type="button"
                        onClick={() => { setActiveChannel(ch); setPreview(null); prevPreviewKey.current = ''; }}
                        disabled={!hasTemplates}
                        className={`flex flex-1 items-center justify-center gap-1.5 border-r border-slate-200 py-2 text-[11px] font-bold transition last:border-r-0 ${
                          active
                            ? 'bg-[#0B3B2E] text-white'
                            : hasTemplates
                            ? 'bg-white text-slate-600 hover:bg-slate-50'
                            : 'cursor-not-allowed bg-slate-50 text-slate-300'
                        }`}
                      >
                        <Icon size={11} />
                        {meta?.label || ch}
                      </button>
                    );
                  })}
                </div>
              )}

              {/* template — thin list, not cards */}
              <div className="border-b border-slate-200 px-3 py-2.5">
                <div className="mb-1.5 flex items-center justify-between">
                  <p className="text-[10px] font-black uppercase tracking-widest text-slate-400">Template</p>
                  {templatesForChannel.length > 0 && (
                    <span className="text-[10px] font-bold text-slate-400">{templatesForChannel.length}</span>
                  )}
                </div>

                {loadingTemplates && (
                  <div className="flex items-center justify-center border border-dashed border-slate-200 py-4 text-[11px] text-slate-400">
                    <FaSyncAlt className="mr-2 animate-spin" size={10} /> Loading…
                  </div>
                )}
                {!loadingTemplates && !templatesForChannel.length && (
                  <div className="border border-dashed border-slate-200 px-3 py-3 text-center text-[11px] text-slate-400">
                    No templates for this context.
                  </div>
                )}
                {!loadingTemplates && templatesForChannel.length > 0 && (
                  <div className="max-h-[170px] divide-y divide-slate-100 overflow-y-auto border border-slate-200">
                    {templatesForChannel.map((t) => {
                      const isSelected = selectedTemplateKey === t.key;
                      return (
                        <button
                          key={t.key}
                          type="button"
                          title={t.description || t.name}
                          onClick={() => { setSelectedTemplateKey(t.key); setPreview(null); prevPreviewKey.current = ''; }}
                          className={`flex w-full items-center justify-between gap-2 px-2.5 py-1.5 text-left text-[11px] transition ${
                            isSelected ? 'bg-[#EBF5EF] font-bold text-[#0B3B2E]' : 'text-slate-700 hover:bg-slate-50'
                          }`}
                        >
                          <span className="truncate">{t.name}</span>
                          <span className="flex shrink-0 items-center gap-1.5">
                            {t.sendMode && (
                              <span className={`px-1 py-0.5 text-[8px] font-black uppercase tracking-wide ${isSelected ? 'bg-[#0B3B2E]/10' : 'bg-slate-100 text-slate-400'}`}>
                                {t.sendMode}
                              </span>
                            )}
                            {isSelected && <FaCheckCircle size={9} />}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* message body */}
              <div className="border-b border-slate-200 px-3 py-2.5">
                <div className="mb-1.5 flex items-center justify-between">
                  <p className="text-[10px] font-black uppercase tracking-widest text-slate-400">Message Body</p>
                  {activeChannel === 'sms' && customBody && (
                    <span className={`text-[10px] font-bold tabular-nums ${smsInfo.segments > 1 ? 'text-amber-600' : 'text-slate-400'}`}>
                      {smsInfo.chars} ch · {smsInfo.segments} SMS
                    </span>
                  )}
                </div>
                <textarea
                  rows={activeChannel === 'sms' ? 5 : 4}
                  value={customBody}
                  onChange={(e) => setCustomBody(e.target.value)}
                  placeholder={
                    activeChannel === 'sms'
                      ? 'Type your message… {tenantName}, {amount} etc. are resolved per recipient.'
                      : 'Type your email body…'
                  }
                  className="w-full resize-none border border-slate-200 bg-white px-2.5 py-2 text-[11px] text-slate-800 outline-none transition focus:border-[#0B3B2E] focus:ring-1 focus:ring-[#0B3B2E]/20"
                />
                {activeChannel === 'sms' && customBody && (
                  <div className="mt-1.5 space-y-1">
                    <div className="flex justify-between text-[10px] text-slate-400">
                      <span>{smsInfo.encoding}</span>
                      <span>{smsInfo.remaining} remaining</span>
                    </div>
                    <div className="h-1 w-full overflow-hidden bg-slate-200">
                      <div
                        className={`h-1 transition-all duration-300 ${
                          smsInfo.segments > 2 ? 'bg-red-500' : smsInfo.segments > 1 ? 'bg-amber-400' : 'bg-emerald-500'
                        }`}
                        style={{ width: `${smsSegmentProgress(smsInfo)}%` }}
                      />
                    </div>
                  </div>
                )}
              </div>

              {/* sender profile — one thin block, not a card. Wraps (never truncates) since the
                  email profile's status reason can run considerably longer than the SMS one. */}
              <div className="border-b border-slate-200 px-3 py-2">
                <p className="mb-1 text-[10px] font-black uppercase tracking-widest text-slate-400">Sender</p>
                {profileStatus ? (
                  <p className="flex items-start gap-1.5 text-[11px] leading-snug">
                    <span className={`mt-[3px] h-1.5 w-1.5 shrink-0 rounded-full ${
                      profileStatus.code === 'active' ? 'bg-emerald-500' : profileStatus.code === 'configured' ? 'bg-blue-500' : 'bg-amber-500'
                    }`} />
                    <span>
                      <span className="font-bold text-slate-700">{profileStatus.label || 'Profile'}</span>
                      {profileStatus.reason && <span className="text-slate-400"> — {profileStatus.reason}</span>}
                    </span>
                  </p>
                ) : (
                  <p className="text-[11px] text-slate-400">Not configured</p>
                )}
              </div>

              {/* test SMS — thin collapsible row */}
              {activeChannel === 'sms' && (
                <div className="border-b border-slate-200 px-3 py-2">
                  <button
                    type="button"
                    onClick={() => setShowTestPanel((prev) => !prev)}
                    className="flex w-full items-center justify-between text-[11px] font-bold text-slate-500 hover:text-slate-700"
                  >
                    <span className="flex items-center gap-1.5">
                      <FaVial size={9} />
                      Send Test SMS
                    </span>
                    <FaChevronDown size={9} className={`transition-transform ${showTestPanel ? 'rotate-180' : ''}`} />
                  </button>
                  {showTestPanel && (
                    <div className="mt-2 space-y-1.5">
                      <input
                        type="tel"
                        placeholder="+254712345678"
                        value={testPhone}
                        onChange={(e) => setTestPhone(e.target.value)}
                        className="w-full border border-slate-200 bg-white px-2.5 py-1.5 text-[11px] outline-none focus:border-[#0B3B2E] focus:ring-1 focus:ring-[#0B3B2E]/20"
                      />
                      <textarea
                        rows={2}
                        placeholder="Custom test message (optional)"
                        value={testMessage}
                        onChange={(e) => setTestMessage(e.target.value)}
                        className="w-full resize-none border border-slate-200 bg-white px-2.5 py-1.5 text-[11px] outline-none focus:border-[#0B3B2E] focus:ring-1 focus:ring-[#0B3B2E]/20"
                      />
                      <button
                        type="button"
                        onClick={handleTestSms}
                        disabled={testSending || !testPhone.trim()}
                        className="flex w-full items-center justify-center gap-1.5 bg-amber-500 px-3 py-1.5 text-[11px] font-bold text-white hover:bg-amber-600 disabled:cursor-not-allowed disabled:opacity-60"
                      >
                        <FaVial size={9} />
                        {testSending ? 'Sending…' : 'Send Test SMS'}
                      </button>
                    </div>
                  )}
                </div>
              )}

              {/* actions — directly under the content (not force-pushed to the panel's full
                  height), since channels like email have nothing further to fill that gap with */}
              {overLimit && (
                <p className="mx-3 mt-2 border border-rose-200 bg-rose-50 px-2 py-1 text-[11px] font-semibold text-rose-700">{RECIPIENT_LIMIT_MESSAGE}</p>
              )}
              <div className="flex gap-2 px-3 py-2.5">
                <button
                  type="button"
                  onClick={handlePreview}
                  disabled={previewLoading || loadingTemplates || !selectedTemplateKey}
                  className="flex flex-1 items-center justify-center gap-1.5 border border-slate-200 bg-white px-2 py-1.5 text-[11px] font-bold text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <FaSyncAlt size={10} className={previewLoading ? 'animate-spin' : ''} />
                  Refresh
                </button>
                <button
                  type="button"
                  onClick={handleSend}
                  disabled={sending || previewLoading || !preview || sendableCount === 0 || sentKey === currentSendKey || overLimit}
                  className="flex flex-1 items-center justify-center gap-1.5 bg-[#0B3B2E] px-2 py-1.5 text-[11px] font-bold text-white hover:bg-[#0A3127] disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <FaPaperPlane size={10} />
                  {sending ? 'Sending…' : `Send${sendableCount > 0 ? ` (${sendableCount})` : ''}`}
                </button>
              </div>
            </div>

            {/* ── RIGHT PANEL ── */}
            <div className="flex min-h-0 flex-col overflow-hidden">

              {/* stats — one thin plain-text strip, no boxes */}
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1 border-b border-slate-200 px-4 py-2 text-[11px] text-slate-500">
                <span><b className="text-slate-800">{normalizedIds.length}</b> Recipient{normalizedIds.length !== 1 ? 's' : ''}</span>
                <span><b className={preview && sendableCount > 0 ? 'text-emerald-700' : 'text-slate-800'}>{preview ? sendableCount : '—'}</b> Sendable</span>
                <span><b className={blockedCount > 0 ? 'text-red-600' : 'text-slate-800'}>{preview ? blockedCount : '—'}</b> Blocked</span>
                {hasSendResults ? (
                  <span><b className="text-blue-700">{sentCount}</b> Sent</span>
                ) : (
                  <span>
                    <b className="text-slate-800">{activeChannel === 'sms' && smsInfo.segments > 0 ? smsInfo.segments : '—'}</b>{' '}
                    {activeChannel === 'sms' ? 'SMS Parts' : 'Attachments'}
                  </span>
                )}
              </div>

              {/* blocked alert — thin line */}
              {preview && blockedCount > 0 && !hasSendResults && (
                <div className="flex items-start gap-2 border-b border-amber-100 bg-amber-50 px-4 py-2 text-[11px] text-amber-800">
                  <FaExclamationTriangle size={10} className="mt-0.5 shrink-0 text-amber-500" />
                  <span><b>{blockedCount}</b> recipient{blockedCount !== 1 ? 's' : ''} cannot receive this — {blockedSummary}</span>
                </div>
              )}

              {/* sample message — one compact quote line, no avatar/card */}
              {!previewLoading && previews.length > 0 && (
                <SamplePreviewLine
                  item={previews[Math.min(sampleIndex, previews.length - 1)]}
                  index={Math.min(sampleIndex, previews.length - 1)}
                  total={previews.length}
                  onPrev={() => setSampleIndex((p) => Math.max(0, p - 1))}
                  onNext={() => setSampleIndex((p) => Math.min(previews.length - 1, p + 1))}
                  isSms={activeChannel === 'sms'}
                />
              )}

              {/* recipients table */}
              <div className="min-h-0 flex-1 overflow-y-auto">
                {!preview && !previewLoading && (
                  <div className="flex flex-col items-center justify-center py-16 text-center">
                    <p className="text-[12px] font-semibold text-slate-400">No preview yet</p>
                    <p className="mt-0.5 text-[11px] text-slate-300">Select a template, then click Refresh.</p>
                  </div>
                )}

                {previewLoading && (
                  <div className="flex flex-col items-center justify-center py-16 text-center">
                    <FaSyncAlt className="mb-2 animate-spin text-slate-300" size={18} />
                    <p className="text-[11px] text-slate-400">Preparing preview…</p>
                  </div>
                )}

                {!previewLoading && previews.length > 0 && (
                  <table className="w-full border-collapse text-xs">
                    <thead className="sticky top-0 bg-[#0B3B2E] text-white">
                      <tr>
                        <th className="w-6 px-2 py-1.5" />
                        <th className="px-2 py-1.5 text-left text-[10px] font-black uppercase tracking-widest">Recipient ({previews.length})</th>
                        <th className="px-2 py-1.5 text-left text-[10px] font-black uppercase tracking-widest">Contact</th>
                        <th className="px-2 py-1.5 text-left text-[10px] font-black uppercase tracking-widest">Message</th>
                        <th className="px-2 py-1.5 text-left text-[10px] font-black uppercase tracking-widest">Status</th>
                      </tr>
                    </thead>
                    <tbody>
                      {previews.map((item) => {
                        const result = hasSendResults
                          ? (preview?.results || []).find((r) => r.recordId === item.recordId)
                          : null;
                        const expanded = expandedPreviewId === item.recordId;
                        return (
                          <RecipientRows
                            key={item.recordId}
                            item={item}
                            result={result}
                            channel={activeChannel}
                            expanded={expanded}
                            onToggle={() => setExpandedPreviewId((prev) => (prev === item.recordId ? null : item.recordId))}
                          />
                        );
                      })}
                    </tbody>
                  </table>
                )}
              </div>
            </div>
          </div>
        )}

        {/* ══ HISTORY TAB ══ */}
        {activeTab === 'history' && (
          <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
            <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 bg-slate-50 px-4 py-2">
              <p className="text-[10px] font-black uppercase tracking-widest text-slate-400">Channel</p>
              {['all', 'sms', 'email'].map((f) => (
                <button
                  key={f}
                  type="button"
                  onClick={() => setHistoryFilter(f)}
                  className={`border px-2.5 py-1 text-[10px] font-bold uppercase transition ${
                    historyFilter === f
                      ? 'border-[#0B3B2E] bg-[#0B3B2E] text-white'
                      : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                  }`}
                >
                  {f}
                </button>
              ))}
              <button
                type="button"
                onClick={loadHistory}
                disabled={historyLoading}
                className="ml-auto flex items-center gap-1.5 border border-slate-200 bg-white px-2.5 py-1 text-[10px] font-bold text-slate-600 hover:bg-slate-50"
              >
                <FaSyncAlt size={9} className={historyLoading ? 'animate-spin' : ''} />
                Refresh
              </button>
            </div>

            <div className="min-h-0 flex-1 overflow-auto">
              {historyLoading && (
                <div className="flex items-center justify-center py-14 text-[11px] text-slate-400">
                  <FaSyncAlt className="mr-2 animate-spin" size={11} /> Loading history…
                </div>
              )}
              {!historyLoading && historyLogs.length === 0 && (
                <div className="flex flex-col items-center justify-center py-16 text-center text-[11px] text-slate-400">
                  No sent messages found.
                </div>
              )}
              {!historyLoading && historyLogs.length > 0 && (
                <table className="w-full border-collapse text-[11px]">
                  <thead className="sticky top-0 bg-[#0B3B2E] text-white">
                    <tr>
                      {['Time', 'Ch.', 'Recipient', 'Template', 'Status', 'Msg ID', 'Preview'].map((h) => (
                        <th key={h} className="px-3 py-1.5 text-left text-[10px] font-black uppercase tracking-widest">{h}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {historyLogs.map((log) => (
                      <tr key={log._id} className="border-b border-gray-100 hover:bg-slate-50">
                        <td className="whitespace-nowrap px-3 py-1.5 text-slate-500">{fmtDateTime(log.sentAt || log.createdAt)}</td>
                        <td className="px-3 py-1.5">
                          <span className="inline-flex items-center gap-1 border border-slate-200 px-1.5 py-0.5 text-[9px] font-bold uppercase text-slate-600">
                            {log.channel === 'sms' ? <FaSms size={8} /> : <FaEnvelope size={8} />}
                            {log.channel}
                          </span>
                        </td>
                        <td className="px-3 py-1.5">
                          <div className="font-semibold text-slate-800">{log.recipientName || '—'}</div>
                          <div className="text-[10px] text-slate-400">{log.to || '—'}</div>
                        </td>
                        <td className="px-3 py-1.5">
                          <div className="text-slate-700">{log.templateName || contextLabel(log.contextType)}</div>
                          {log.isTest && <span className="text-[9px] font-bold uppercase text-violet-600">Test</span>}
                        </td>
                        <td className="px-3 py-1.5">
                          <StatusBadge status={log.status} />
                          {log.error && (
                            <div className="mt-0.5 max-w-[120px] truncate text-[10px] text-red-500" title={log.error}>
                              {log.error}
                            </div>
                          )}
                        </td>
                        <td className="px-3 py-1.5 font-mono text-[10px] text-slate-400">
                          {log.providerMessageId ? truncate(log.providerMessageId, 18) : '—'}
                        </td>
                        <td className="max-w-[220px] px-3 py-1.5 text-slate-600">{truncate(log.body, 70)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

// ─── sub-components ──────────────────────────────────────────────────────────

// A single compact preview line — no avatar, no card, just the resolved message with
// prev/next navigation when several recipients have different resolved bodies.
const SamplePreviewLine = ({ item, index, total, onPrev, onNext, isSms }) => {
  const info = countSmsInfo(item?.body);
  const hasNav = total > 1;
  return (
    <div className="border-b border-slate-200 px-4 py-2.5">
      <div className="mb-1.5 flex items-center gap-2">
        <p className="text-[10px] font-black uppercase tracking-widest text-slate-400">Message Preview</p>
        {hasNav && (
          <div className="flex items-center gap-1">
            <button type="button" onClick={onPrev} disabled={index === 0} className="text-slate-400 hover:text-slate-700 disabled:opacity-30">
              <FaChevronLeft size={9} />
            </button>
            <span className="text-[10px] font-bold tabular-nums text-slate-500">{index + 1}/{total}</span>
            <button type="button" onClick={onNext} disabled={index === total - 1} className="text-slate-400 hover:text-slate-700 disabled:opacity-30">
              <FaChevronRight size={9} />
            </button>
          </div>
        )}
        <span className="ml-auto truncate text-[10px] font-semibold text-slate-400">{item?.recipientName}</span>
        <StatusBadge status={item?.canSend ? 'ready' : 'blocked'} map={RECIPIENT_STATUS_MAP} />
      </div>
      <div className="border-l-2 border-[#0B3B2E] bg-slate-50 px-3 py-2 text-[11px] leading-relaxed text-slate-800 whitespace-pre-wrap">
        {item?.body || '—'}
      </div>
      {isSms && info.chars > 0 && (
        <p className="mt-1 text-right text-[10px] text-slate-400">
          {info.chars} ch · {info.segments} part{info.segments !== 1 ? 's' : ''} · {info.encoding} · {info.remaining} remaining
        </p>
      )}
    </div>
  );
};

const RecipientRows = ({ item, result, channel, expanded, onToggle }) => {
  const hasSent   = result?.status === 'sent';
  const hasFailed = result?.status === 'failed';
  const rowStatus = hasSent ? 'sent' : hasFailed ? 'failed' : item.canSend ? 'ready' : 'blocked';
  const contact   = channel === 'sms' ? item.recipientPhone : item.recipientEmail;
  const hasDetail = Boolean(
    item.missingPlaceholders?.length || (!item.canSend && item.reason) || result?.messageId || result?.cost || (result?.message && hasFailed)
  );

  return (
    <>
      <tr
        onClick={hasDetail ? onToggle : undefined}
        className={`border-b border-gray-100 ${hasDetail ? 'cursor-pointer' : ''} ${expanded ? 'bg-slate-50' : 'hover:bg-slate-50'}`}
      >
        <td className="px-2 py-1.5 text-center text-slate-300">
          {hasDetail && <FaChevronDown size={9} className={`inline transition-transform ${expanded ? 'rotate-180' : ''}`} />}
        </td>
        <td className="max-w-[140px] truncate px-2 py-1.5 font-semibold text-slate-800">{item.recipientName || 'Recipient'}</td>
        <td className="whitespace-nowrap px-2 py-1.5 text-slate-500">
          <span className="inline-flex items-center gap-1">
            {channel === 'sms' ? <FaPhone size={8} /> : <FaEnvelope size={8} />}
            {contact || <span className="text-red-400">None</span>}
          </span>
        </td>
        <td className="max-w-[260px] truncate px-2 py-1.5 text-slate-500">{truncate(item.body, 60) || '—'}</td>
        <td className="px-2 py-1.5"><StatusBadge status={rowStatus} map={RECIPIENT_STATUS_MAP} /></td>
      </tr>
      {expanded && hasDetail && (
        <tr className="border-b border-gray-100 bg-slate-50">
          <td colSpan={5} className="px-4 py-2.5 text-[11px]">
            <div className="space-y-1.5">
              {item.missingPlaceholders?.length > 0 && (
                <p className="flex items-center gap-1.5 font-semibold text-red-600">
                  <FaExclamationTriangle size={10} /> Missing values: {item.missingPlaceholders.join(', ')}
                </p>
              )}
              {!item.canSend && item.reason && (
                <p className="flex items-center gap-1.5 text-red-600">
                  <FaLock size={9} /> {item.reason}
                </p>
              )}
              {result?.messageId && <p className="font-mono text-slate-400">Provider ID: {result.messageId}</p>}
              {result?.cost && <p className="text-slate-500">Cost: {result.cost}</p>}
              {result?.message && hasFailed && <p className="text-red-600">{result.message}</p>}
            </div>
          </td>
        </tr>
      )}
    </>
  );
};

export default CommunicationComposerModal;
