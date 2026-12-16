'use client';

import { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import {
  collection,
  onSnapshot,
  doc,
  setDoc,
  deleteDoc,
  query,
  orderBy,
  serverTimestamp,
} from 'firebase/firestore';
import { db } from '@/lib/firebase';
import { Plus, Trash2, Printer, Loader2, Check, Globe, Save, AlertTriangle, FileDown } from 'lucide-react';
import * as XLSX from 'xlsx';

// ─── Types ──────────────────────────────────────────────────────────────────────
type Side = 'bor' | 'kone';
type Lang = 'bn' | 'en';

interface GuestRow {
  id: string;
  name: string;
  relation: string;
  side: Side;
  count: number; // জন
  phone: string;
  cardGiven: boolean; // কার্ড দেওয়া হয়েছে
  attending: boolean; // আসবেন
}

interface VillageSummary {
  id: string;
  name: string;
  guests: GuestRow[];
}

type SaveStatus = 'idle' | 'dirty' | 'saving' | 'saved' | 'error';

const MIN_PRINT_ROWS = 22;

// ─── Helpers ──────────────────────────────────────────────────────────────────
const BENGALI_DIGITS = ['০', '১', '২', '৩', '৪', '৫', '৬', '৭', '৮', '৯'];

function toBengaliDigits(n: number): string {
  const safe = Number.isFinite(n) ? Math.trunc(n) : 0;
  return String(safe)
    .split('')
    .map((ch) => (ch >= '0' && ch <= '9' ? BENGALI_DIGITS[+ch] : ch))
    .join('');
}

function makeId(): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) {
    return crypto.randomUUID();
  }
  return `id-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

// Excel sheet names: max 31 chars, no : \ / ? * [ ], and must be unique within the workbook.
function uniqueSheetName(rawName: string, used: Set<string>): string {
  const base = (rawName || 'Village').replace(/[:\\/?*[\]]/g, ' ').trim().slice(0, 31) || 'Village';
  let candidate = base;
  let suffix = 2;
  while (used.has(candidate.toLowerCase())) {
    const tag = ` ${suffix}`;
    candidate = base.slice(0, 31 - tag.length) + tag;
    suffix += 1;
  }
  used.add(candidate.toLowerCase());
  return candidate;
}

function newGuestRow(): GuestRow {
  return {
    id: makeId(),
    name: '',
    relation: '',
    side: 'bor',
    count: 1,
    phone: '',
    cardGiven: false,
    attending: false,
  };
}

// ─── Translations ───────────────────────────────────────────────────────────────
const TRANSLATIONS = {
  bn: {
    pageTitle: 'অতিথি তালিকা',
    pageSubtitle: 'বিয়ের পরিকল্পনা খাতা · ৫',
    switchLangTo: 'English',
    villageSelectLabel: 'গ্রাম নির্বাচন করুন',
    newVillage: 'নতুন গ্রাম',
    newVillagePlaceholder: 'নতুন গ্রামের নাম',
    create: 'তৈরি করুন',
    cancel: 'বাতিল',
    deleteVillage: 'এই গ্রাম মুছুন',
    deleteVillageConfirm: (name: string) =>
      `"${name}" তালিকাটি পুরোপুরি মুছে ফেলতে চান? এটি ফিরিয়ে আনা যাবে না।`,
    defaultVillageFallback: 'এই গ্রাম',
    defaultVillageName: 'নতুন গ্রাম',
    unnamedVillage: '(নামহীন গ্রাম)',
    print: 'প্রিন্ট করুন',
    save: 'সংরক্ষণ করুন',
    saving: 'সংরক্ষণ হচ্ছে...',
    saved: 'সংরক্ষিত হয়েছে',
    unsavedChanges: 'অসংরক্ষিত পরিবর্তন আছে',
    saveFailed: 'সংরক্ষণ ব্যর্থ হয়েছে, আবার চেষ্টা করুন',
    unsavedConfirm: 'আপনার অসংরক্ষিত পরিবর্তন আছে। সংরক্ষণ না করে চালিয়ে যাবেন?',
    villageLabel: 'গ্রামের নাম',
    villagePlaceholder: 'গ্রামের নাম লিখুন',
    groomSide: 'বরপক্ষ',
    brideSide: 'কনেপক্ষ',
    totalGuests: 'মোট অতিথি',
    colSerial: 'ক্রম',
    colName: 'নাম',
    colRelation: 'সম্পর্ক',
    colCount: 'জন',
    colPhone: 'ফোন',
    colCard: 'কার্ড',
    colAttend: 'আসবেন',
    colActionsSr: 'মুছুন',
    srName: 'নাম',
    srRelation: 'সম্পর্ক',
    srCount: 'জন',
    srPhone: 'ফোন',
    srCard: 'কার্ড দেওয়া হয়েছে',
    srAttend: 'আসবেন',
    deleteRowAria: 'এই অতিথি মুছুন',
    sideGroom: 'বর',
    sideBride: 'কনে',
    sideGroupAria: 'পক্ষ',
    sidePrintGroom: '(বরপক্ষ)',
    sidePrintBride: '(কনেপক্ষ)',
    addGuest: 'অতিথি যোগ করুন',
    cardsGivenLabel: 'কার্ড দেওয়া হয়েছে',
    attendingLabel: 'আসবেন বলে নিশ্চিত',
    footerNote: 'আরও অতিথির জন্য এই পাতাটি একাধিকবার প্রিন্ট করুন।',
    loading: 'লোড হচ্ছে...',
    grandTotalGuests: 'সর্বমোট তালিকা',
    grandTotalCards: 'সর্বমোট কার্ড',
    selectAllCard: 'সব কার্ড নির্বাচন করুন',
    selectAllAttend: 'সবাইকে আসবেন হিসেবে চিহ্নিত করুন',
    exportExcel: 'এক্সেল ডাউনলোড',
  },
  en: {
    pageTitle: 'Guest List',
    pageSubtitle: 'Wedding Planning Notebook · 5',
    switchLangTo: 'বাংলা',
    villageSelectLabel: 'Select village',
    newVillage: 'New Village',
    newVillagePlaceholder: 'New village name',
    create: 'Create',
    cancel: 'Cancel',
    deleteVillage: 'Delete this village',
    deleteVillageConfirm: (name: string) =>
      `Permanently delete the "${name}" list? This cannot be undone.`,
    defaultVillageFallback: 'this village',
    defaultVillageName: 'New Village',
    unnamedVillage: '(Unnamed village)',
    print: 'Print',
    save: 'Save',
    saving: 'Saving...',
    saved: 'Saved',
    unsavedChanges: 'Unsaved changes',
    saveFailed: 'Save failed — try again',
    unsavedConfirm: 'You have unsaved changes. Continue without saving?',
    villageLabel: 'Village Name',
    villagePlaceholder: 'Enter village name',
    groomSide: "Groom's Side",
    brideSide: "Bride's Side",
    totalGuests: 'Total Guests',
    colSerial: 'No.',
    colName: 'Name',
    colRelation: 'Relation',
    colCount: 'Count',
    colPhone: 'Phone',
    colCard: 'Card',
    colAttend: 'Attending',
    colActionsSr: 'Delete',
    srName: 'Name',
    srRelation: 'Relation',
    srCount: 'Count',
    srPhone: 'Phone',
    srCard: 'Invitation card given',
    srAttend: 'Attending',
    deleteRowAria: 'Delete this guest',
    sideGroom: 'Groom',
    sideBride: 'Bride',
    sideGroupAria: 'Side',
    sidePrintGroom: "(Groom's side)",
    sidePrintBride: "(Bride's side)",
    addGuest: 'Add Guest',
    cardsGivenLabel: 'Cards given',
    attendingLabel: 'Confirmed attending',
    footerNote: 'Print this page multiple times for more guests.',
    loading: 'Loading...',
    grandTotalGuests: 'Total List Count',
    grandTotalCards: 'Total Card Count',
    selectAllCard: 'Select all cards',
    selectAllAttend: 'Mark all as attending',
    exportExcel: 'Export Excel',
  },
} as const;

export default function GuestListDashboard() {
  const [lang, setLang] = useState<Lang>('bn');
  const t = TRANSLATIONS[lang];

  const [villages, setVillages] = useState<VillageSummary[]>([]);
  const [activeVillageId, setActiveVillageId] = useState<string | null>(null);
  const [villageName, setVillageName] = useState('');
  const [guests, setGuests] = useState<GuestRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [saveStatus, setSaveStatus] = useState<SaveStatus>('idle');
  const [newVillageDraft, setNewVillageDraft] = useState('');
  const [showNewVillageInput, setShowNewVillageInput] = useState(false);

  const hasSeededDefault = useRef(false);
  const tRef = useRef(t);
  useEffect(() => {
    tRef.current = t;
  }, [t]);

  // Mirrors saveStatus so the Firestore listener (created once per village,
  // not re-created on every keystroke) can check "is there unsaved local
  // work right now?" without becoming a stale closure.
  const dirtyRef = useRef(false);
  useEffect(() => {
    dirtyRef.current = saveStatus === 'dirty';
  }, [saveStatus]);

  const formatNum = useCallback((n: number) => (lang === 'bn' ? toBengaliDigits(n) : String(Number.isFinite(n) ? Math.trunc(n) : 0)), [lang]);

  // Warn before leaving the tab with unsaved edits — there is no autosave now.
  useEffect(() => {
    const handler = (e: BeforeUnloadEvent) => {
      if (!dirtyRef.current) return;
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', handler);
    return () => window.removeEventListener('beforeunload', handler);
  }, []);

  // ── Subscribe to the list of villages ──────────────────────────────────────
  useEffect(() => {
    const q = query(collection(db, 'guestVillages'), orderBy('name'));
    const unsub = onSnapshot(q, (snap) => {
      const list: VillageSummary[] = snap.docs.map((d) => {
        const data = d.data();
        return {
          id: d.id,
          name: (data.name as string) || tRef.current.unnamedVillage,
          guests: Array.isArray(data.guests) ? (data.guests as GuestRow[]) : [],
        };
      });
      setVillages(list);
      setLoading(false);

      if (list.length === 0) {
        if (!hasSeededDefault.current) {
          hasSeededDefault.current = true;
          const id = makeId();
          setDoc(doc(db, 'guestVillages', id), {
            name: tRef.current.defaultVillageName,
            guests: [],
            updatedAt: serverTimestamp(),
          }).catch(() => {});
        }
        return;
      }

      setActiveVillageId((prev) => (prev && list.some((v) => v.id === prev) ? prev : list[0].id));
    });
    return () => unsub();
  }, []);

  // ── Subscribe to the active village document ────────────────────────────────
  // Skips applying an incoming snapshot while there are unsaved local edits,
  // so a remote update (e.g. this page's own save echoing back, or another
  // tab) never clobbers text the user is still typing.
  useEffect(() => {
    if (!activeVillageId) return;
    const unsub = onSnapshot(doc(db, 'guestVillages', activeVillageId), (snap) => {
      if (dirtyRef.current) return;
      const data = snap.data();
      setVillageName((data?.name as string) ?? '');
      const loadedGuests = Array.isArray(data?.guests) ? (data!.guests as GuestRow[]) : [];
      setGuests(loadedGuests);
      setSaveStatus('idle');
    });
    return () => unsub();
  }, [activeVillageId]);

  const handleSave = useCallback(async () => {
    if (!activeVillageId) return;
    setSaveStatus('saving');
    try {
      await setDoc(
        doc(db, 'guestVillages', activeVillageId),
        { name: villageName, guests, updatedAt: serverTimestamp() },
        { merge: true }
      );
      setSaveStatus('saved');
    } catch {
      setSaveStatus('error');
    }
  }, [activeVillageId, villageName, guests]);

  // ── Derived totals ───────────────────────────────────────────────────────────
  const totals = useMemo(() => {
    let bor = 0;
    let kone = 0;
    let total = 0;
    let cards = 0;
    let attending = 0;
    for (const g of guests) {
      const c = Number(g.count) || 0;
      total += c;
      if (g.side === 'kone') kone += c;
      else bor += c;
      if (g.cardGiven) cards += 1;
      if (g.attending) attending += 1;
    }
    return { bor, kone, total, cards, attending };
  }, [guests]);

  // ── Grand totals across every village ───────────────────────────────────────
  // Uses the live (possibly-unsaved) local state for the active village, and the
  // last-saved Firestore snapshot for every other village.
  const grandTotals = useMemo(() => {
    let totalGuests = 0;
    let totalCards = 0;
    for (const v of villages) {
      if (v.id === activeVillageId) {
        totalGuests += totals.total;
        totalCards += totals.cards;
        continue;
      }
      for (const g of v.guests) {
        totalGuests += Number(g.count) || 0;
        if (g.cardGiven) totalCards += 1;
      }
    }
    return { totalGuests, totalCards };
  }, [villages, activeVillageId, totals]);

  // ── Export every village to a single .xlsx workbook ─────────────────────────
  // Uses live local state for the active village, last-saved data for the rest.
  const handleExportExcel = useCallback(() => {
    const villageData = villages.map((v) => ({
      name: v.id === activeVillageId ? villageName : v.name,
      guests: v.id === activeVillageId ? guests : v.guests,
    }));

    let grandAttending = 0;
    const summaryRows = villageData.map((v) => {
      let total = 0;
      let cards = 0;
      let attending = 0;
      for (const g of v.guests) {
        total += Number(g.count) || 0;
        if (g.cardGiven) cards += 1;
        if (g.attending) attending += 1;
      }
      grandAttending += attending;
      return {
        Village: v.name,
        'Total Guests': total,
        'Cards Given': cards,
        'Confirmed Attending': attending,
      };
    });
    summaryRows.push({
      Village: 'TOTAL',
      'Total Guests': grandTotals.totalGuests,
      'Cards Given': grandTotals.totalCards,
      'Confirmed Attending': grandAttending,
    });

    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(summaryRows), 'Summary');

    const usedSheetNames = new Set<string>(['summary']);
    for (const v of villageData) {
      const rows = v.guests.map((g, idx) => ({
        'No.': idx + 1,
        Name: g.name,
        Relation: g.relation,
        Side: g.side === 'kone' ? 'Bride' : 'Groom',
        Count: Number(g.count) || 0,
        Phone: g.phone,
        'Card Given': g.cardGiven ? 'Yes' : 'No',
        Attending: g.attending ? 'Yes' : 'No',
      }));
      const sheet = XLSX.utils.json_to_sheet(rows);
      XLSX.utils.book_append_sheet(wb, sheet, uniqueSheetName(v.name, usedSheetNames));
    }

    XLSX.writeFile(wb, 'Guest List.xlsx');
  }, [villages, activeVillageId, villageName, guests, grandTotals]);

  const updateGuest = useCallback((id: string, patch: Partial<GuestRow>) => {
    setGuests((prev) => prev.map((g) => (g.id === id ? { ...g, ...patch } : g)));
    setSaveStatus('dirty');
  }, []);

  const allCardsGiven = guests.length > 0 && guests.every((g) => g.cardGiven);
  const allAttending = guests.length > 0 && guests.every((g) => g.attending);

  const setAllCardGiven = useCallback((checked: boolean) => {
    setGuests((prev) => prev.map((g) => ({ ...g, cardGiven: checked })));
    setSaveStatus('dirty');
  }, []);

  const setAllAttending = useCallback((checked: boolean) => {
    setGuests((prev) => prev.map((g) => ({ ...g, attending: checked })));
    setSaveStatus('dirty');
  }, []);

  const addGuest = useCallback(() => {
    setGuests((prev) => [...prev, newGuestRow()]);
    setSaveStatus('dirty');
  }, []);

  const removeGuest = useCallback((id: string) => {
    setGuests((prev) => prev.filter((g) => g.id !== id));
    setSaveStatus('dirty');
  }, []);

  // Switching away from a village with unsaved edits discards them — confirm first.
  const confirmDiscardIfDirty = useCallback(() => {
    if (saveStatus !== 'dirty' && saveStatus !== 'error') return true;
    return window.confirm(t.unsavedConfirm);
  }, [saveStatus, t]);

  const handleSwitchVillage = (id: string) => {
    if (id === activeVillageId) return;
    if (!confirmDiscardIfDirty()) return;
    setSaveStatus('idle');
    setActiveVillageId(id);
  };

  const handleCreateVillage = async () => {
    const name = newVillageDraft.trim();
    if (!name) return;
    if (!confirmDiscardIfDirty()) return;
    const id = makeId();
    await setDoc(doc(db, 'guestVillages', id), {
      name,
      guests: [],
      updatedAt: serverTimestamp(),
    });
    setNewVillageDraft('');
    setShowNewVillageInput(false);
    setSaveStatus('idle');
    setActiveVillageId(id);
  };

  const handleDeleteVillage = async () => {
    if (!activeVillageId) return;
    const ok = window.confirm(t.deleteVillageConfirm(villageName || t.defaultVillageFallback));
    if (!ok) return;
    await deleteDoc(doc(db, 'guestVillages', activeVillageId));
    setActiveVillageId(null);
    setVillageName('');
    setGuests([]);
    setSaveStatus('idle');
  };

  const handlePrint = () => {
    window.print();
  };

  const printFillerCount = Math.max(0, MIN_PRINT_ROWS - guests.length);

  if (loading) {
    return (
      <div className="guest-loading">
        <Loader2 className="spin" size={20} />
        <span>{t.loading}</span>
        <style jsx>{`
          .guest-loading {
            display: flex;
            align-items: center;
            justify-content: center;
            gap: 10px;
            padding: 80px 20px;
            color: #5a4e4a;
            font-family: var(--font-hind-siliguri), 'Hind Siliguri', sans-serif;
          }
          .spin {
            animation: guest-spin 1s linear infinite;
          }
          @keyframes guest-spin {
            to {
              transform: rotate(360deg);
            }
          }
        `}</style>
      </div>
    );
  }

  return (
    <div className="guest-page-outer">
      {/* Toolbar — village switcher + print button. Hidden entirely when printing. */}
      <div className="toolbar no-print">
        <div className="toolbar-group">
          <label htmlFor="village-select" className="toolbar-label">
            {t.villageSelectLabel}
          </label>
          <select
            id="village-select"
            className="village-select"
            value={activeVillageId ?? ''}
            onChange={(e) => handleSwitchVillage(e.target.value)}
          >
            {villages.map((v) => (
              <option key={v.id} value={v.id}>
                {v.name}
              </option>
            ))}
          </select>
        </div>

        {!showNewVillageInput ? (
          <button type="button" className="toolbar-btn" onClick={() => setShowNewVillageInput(true)}>
            <Plus size={14} /> {t.newVillage}
          </button>
        ) : (
          <div className="toolbar-group">
            <label htmlFor="new-village-input" className="sr-only">
              {t.newVillagePlaceholder}
            </label>
            <input
              id="new-village-input"
              type="text"
              autoFocus
              className="new-village-input"
              placeholder={t.newVillagePlaceholder}
              value={newVillageDraft}
              onChange={(e) => setNewVillageDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') handleCreateVillage();
                if (e.key === 'Escape') {
                  setShowNewVillageInput(false);
                  setNewVillageDraft('');
                }
              }}
            />
            <button type="button" className="toolbar-btn" onClick={handleCreateVillage}>
              {t.create}
            </button>
            <button
              type="button"
              className="toolbar-btn ghost"
              onClick={() => {
                setShowNewVillageInput(false);
                setNewVillageDraft('');
              }}
            >
              {t.cancel}
            </button>
          </div>
        )}

        <div className="toolbar-spacer" />

        <span className={`save-indicator ${saveStatus}`}>
          {saveStatus === 'dirty' && <>{t.unsavedChanges}</>}
          {saveStatus === 'saving' && (
            <>
              <Loader2 size={13} className="spin" /> {t.saving}
            </>
          )}
          {saveStatus === 'saved' && (
            <>
              <Check size={13} /> {t.saved}
            </>
          )}
          {saveStatus === 'error' && (
            <>
              <AlertTriangle size={13} /> {t.saveFailed}
            </>
          )}
        </span>

        <button
          type="button"
          className="toolbar-btn primary"
          disabled={saveStatus === 'saving' || (saveStatus !== 'dirty' && saveStatus !== 'error')}
          onClick={handleSave}
        >
          <Save size={14} /> {t.save}
        </button>

        {villages.length > 1 && (
          <button type="button" className="toolbar-btn ghost danger" onClick={handleDeleteVillage}>
            <Trash2 size={14} /> {t.deleteVillage}
          </button>
        )}

        <button
          type="button"
          className="toolbar-btn"
          onClick={() => setLang((l) => (l === 'bn' ? 'en' : 'bn'))}
        >
          <Globe size={14} /> {t.switchLangTo}
        </button>

        <button type="button" className="toolbar-btn" onClick={handlePrint}>
          <Printer size={14} /> {t.print}
        </button>

        <button type="button" className="toolbar-btn" onClick={handleExportExcel}>
          <FileDown size={14} /> {t.exportExcel}
        </button>
      </div>

      {/* Grand totals across every village — hidden when printing. */}
      <div className="grand-totals no-print">
        <div className="grand-total-field">
          <span className="grand-total-label">{t.grandTotalGuests}</span>
          <span className="grand-total-value">{formatNum(grandTotals.totalGuests)}</span>
        </div>
        <div className="grand-total-field">
          <span className="grand-total-label">{t.grandTotalCards}</span>
          <span className="grand-total-value">{formatNum(grandTotals.totalCards)}</span>
        </div>
      </div>

      {/* ── The printable sheet ────────────────────────────────────────────── */}
      <div className="sheet">
        <header className="sheet-header">
          <h1 className="sheet-title">{t.pageTitle}</h1>
          <span className="sheet-subtitle">{t.pageSubtitle}</span>
        </header>
        <div className="accent-rule" />

        <div className="village-field">
          <label htmlFor="village-name-input" className="village-label">
            {t.villageLabel}
          </label>
          <input
            id="village-name-input"
            type="text"
            className="village-input"
            value={villageName}
            placeholder={t.villagePlaceholder}
            onChange={(e) => {
              setVillageName(e.target.value);
              setSaveStatus('dirty');
            }}
          />
        </div>

        <div className="summary-row">
          <div className="summary-field">
            <span className="summary-label">{t.groomSide}</span>
            <span className="summary-value">{formatNum(totals.bor)}</span>
          </div>
          <div className="summary-field">
            <span className="summary-label">{t.cardsGivenLabel}</span>
            <span className="summary-value">{formatNum(totals.cards)}</span>
          </div>
          <div className="summary-field">
            <span className="summary-label">{t.attendingLabel}</span>
            <span className="summary-value">{formatNum(totals.attending)}</span>
          </div>
        </div>

        <div className="table-scroll">
          <table className="guest-table">
            <colgroup>
              <col className="col-serial" />
              <col className="col-name" />
              <col className="col-relation" />
              <col className="col-count" />
              <col className="col-phone" />
              <col className="col-card" />
              <col className="col-attend" />
              <col className="col-actions no-print" />
            </colgroup>
            <thead>
              <tr>
                <th scope="col" className="col-serial">{t.colSerial}</th>
                <th scope="col" className="col-name">{t.colName}</th>
                <th scope="col" className="col-relation">{t.colRelation}</th>
                <th scope="col" className="col-count">{t.colCount}</th>
                <th scope="col" className="col-phone">{t.colPhone}</th>
                <th scope="col" className="col-card">
                  <span className="th-with-check">
                    {t.colCard}
                    <span className="checkbox-visual no-print">
                      <input
                        type="checkbox"
                        aria-label={t.selectAllCard}
                        checked={allCardsGiven}
                        onChange={(e) => setAllCardGiven(e.target.checked)}
                      />
                    </span>
                  </span>
                </th>
                <th scope="col" className="col-attend">
                  <span className="th-with-check">
                    {t.colAttend}
                    <span className="checkbox-visual no-print">
                      <input
                        type="checkbox"
                        aria-label={t.selectAllAttend}
                        checked={allAttending}
                        onChange={(e) => setAllAttending(e.target.checked)}
                      />
                    </span>
                  </span>
                </th>
                <th scope="col" className="col-actions no-print">
                  <span className="sr-only">{t.colActionsSr}</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {guests.map((g, idx) => (
                <tr key={g.id}>
                  <td className="col-serial">{formatNum(idx + 1)}</td>
                  <td className="col-name">
                    <label htmlFor={`name-${g.id}`} className="sr-only">{t.srName}</label>
                    <input
                      id={`name-${g.id}`}
                      type="text"
                      className="cell-input"
                      value={g.name}
                      onChange={(e) => updateGuest(g.id, { name: e.target.value })}
                    />
                  </td>
                  <td className="col-relation">
                    <div className="relation-cell">
                      <label htmlFor={`relation-${g.id}`} className="sr-only">{t.srRelation}</label>
                      <input
                        id={`relation-${g.id}`}
                        type="text"
                        className="cell-input relation-input"
                        value={g.relation}
                        onChange={(e) => updateGuest(g.id, { relation: e.target.value })}
                      />
                      <div className="side-toggle no-print" role="group" aria-label={t.sideGroupAria}>
                        <button
                          type="button"
                          className={`side-btn ${g.side === 'bor' ? 'active' : ''}`}
                          aria-pressed={g.side === 'bor'}
                          onClick={() => updateGuest(g.id, { side: 'bor' })}
                        >
                          {t.sideGroom}
                        </button>
                        <button
                          type="button"
                          className={`side-btn ${g.side === 'kone' ? 'active' : ''}`}
                          aria-pressed={g.side === 'kone'}
                          onClick={() => updateGuest(g.id, { side: 'kone' })}
                        >
                          {t.sideBride}
                        </button>
                      </div>
                      <span className="side-print-label print-only">
                        {g.side === 'kone' ? t.sidePrintBride : t.sidePrintGroom}
                      </span>
                    </div>
                  </td>
                  <td className="col-count">
                    <label htmlFor={`count-${g.id}`} className="sr-only">{t.srCount}</label>
                    <input
                      id={`count-${g.id}`}
                      type="number"
                      min={0}
                      className="cell-input count-input"
                      value={g.count}
                      onChange={(e) => updateGuest(g.id, { count: Number(e.target.value) || 0 })}
                    />
                  </td>
                  <td className="col-phone">
                    <label htmlFor={`phone-${g.id}`} className="sr-only">{t.srPhone}</label>
                    <input
                      id={`phone-${g.id}`}
                      type="tel"
                      className="cell-input"
                      value={g.phone}
                      onChange={(e) => updateGuest(g.id, { phone: e.target.value })}
                    />
                  </td>
                  <td className="col-card">
                    <label htmlFor={`card-${g.id}`} className="sr-only">{t.srCard}</label>
                    <span className="checkbox-visual">
                      <input
                        id={`card-${g.id}`}
                        type="checkbox"
                        checked={g.cardGiven}
                        onChange={(e) => updateGuest(g.id, { cardGiven: e.target.checked })}
                      />
                    </span>
                  </td>
                  <td className="col-attend">
                    <label htmlFor={`attend-${g.id}`} className="sr-only">{t.srAttend}</label>
                    <span className="checkbox-visual">
                      <input
                        id={`attend-${g.id}`}
                        type="checkbox"
                        checked={g.attending}
                        onChange={(e) => updateGuest(g.id, { attending: e.target.checked })}
                      />
                    </span>
                  </td>
                  <td className="col-actions no-print">
                    <button
                      type="button"
                      className="row-delete"
                      aria-label={t.deleteRowAria}
                      onClick={() => removeGuest(g.id)}
                    >
                      <Trash2 size={14} />
                    </button>
                  </td>
                </tr>
              ))}

              {/* Print-only blank rows — guarantees at least 22 lines on a printed sheet */}
              {Array.from({ length: printFillerCount }).map((_, i) => (
                <tr key={`filler-${i}`} className="print-only-row">
                  <td className="col-serial">{formatNum(guests.length + i + 1)}</td>
                  <td className="col-name" />
                  <td className="col-relation" />
                  <td className="col-count" />
                  <td className="col-phone" />
                  <td className="col-card">
                    <span className="checkbox-visual-static" />
                  </td>
                  <td className="col-attend">
                    <span className="checkbox-visual-static" />
                  </td>
                  <td className="col-actions no-print" />
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="below-table">
          <button type="button" className="add-row-btn no-print" onClick={addGuest}>
            <Plus size={14} /> {t.addGuest}
          </button>
          <div className="table-stats">
            <span>{t.cardsGivenLabel}: <strong>{formatNum(totals.cards)}</strong></span>
            <span>{t.attendingLabel}: <strong>{formatNum(totals.attending)}</strong></span>
          </div>
        </div>

        <p className="footer-note">{t.footerNote}</p>
      </div>

      <style jsx global>{`
        @media print {
          @page {
            size: A4 portrait;
            margin: 12mm;
          }
        }
      `}</style>

      <style jsx>{`
        .guest-page-outer {
          --guest-accent: #a3191f;
          --guest-text: #2a2422;
          --guest-text-secondary: #5a4e4a;
          --guest-border: #ddd3cf;
          --guest-divider: #eee7e4;
          font-family: var(--font-hind-siliguri), 'Hind Siliguri', sans-serif;
          color: var(--guest-text);
          background: #ece6e2;
          padding: 24px 16px 48px;
          min-height: 100%;
        }
        .sr-only {
          position: absolute;
          width: 1px;
          height: 1px;
          padding: 0;
          margin: -1px;
          overflow: hidden;
          clip: rect(0, 0, 0, 0);
          white-space: nowrap;
          border: 0;
        }
        .print-only {
          display: none;
        }

        /* ── Toolbar ──────────────────────────────────────────────────────── */
        .toolbar {
          display: flex;
          flex-wrap: wrap;
          align-items: center;
          gap: 10px;
          max-width: 920px;
          margin: 0 auto 16px;
          padding: 12px 14px;
          background: #fff;
          border: 1px solid var(--guest-border);
          border-radius: 8px;
        }
        .toolbar-group {
          display: flex;
          align-items: center;
          gap: 8px;
        }
        .toolbar-label {
          font-size: 12px;
          color: var(--guest-text-secondary);
          white-space: nowrap;
        }
        .village-select {
          font-family: inherit;
          font-size: 13px;
          color: var(--guest-text);
          padding: 6px 8px;
          border: 1px solid var(--guest-border);
          border-radius: 5px;
          background: #fff;
        }
        .new-village-input {
          font-family: inherit;
          font-size: 13px;
          padding: 6px 8px;
          border: 1px solid var(--guest-border);
          border-radius: 5px;
          min-width: 160px;
        }
        .toolbar-btn {
          display: inline-flex;
          align-items: center;
          gap: 6px;
          font-family: inherit;
          font-size: 12.5px;
          font-weight: 500;
          padding: 7px 12px;
          border-radius: 5px;
          border: 1px solid var(--guest-border);
          background: #fff;
          color: var(--guest-text);
          cursor: pointer;
          white-space: nowrap;
        }
        .toolbar-btn:hover {
          border-color: var(--guest-accent);
          color: var(--guest-accent);
        }
        .toolbar-btn.primary {
          background: var(--guest-accent);
          border-color: var(--guest-accent);
          color: #fff;
        }
        .toolbar-btn.primary:hover {
          opacity: 0.9;
          color: #fff;
        }
        .toolbar-btn:disabled {
          opacity: 0.45;
          cursor: not-allowed;
        }
        .toolbar-btn.primary:disabled:hover {
          opacity: 0.45;
        }
        .toolbar-btn.ghost {
          background: transparent;
        }
        .toolbar-btn.danger:hover {
          border-color: #a3191f;
          color: #a3191f;
        }
        .toolbar-spacer {
          flex: 1;
        }
        .save-indicator {
          display: inline-flex;
          align-items: center;
          gap: 5px;
          font-size: 11.5px;
          color: var(--guest-text-secondary);
          min-height: 16px;
        }
        .save-indicator.dirty {
          color: #9a6b00;
        }
        .save-indicator.error {
          color: var(--guest-accent);
        }
        .spin {
          animation: guest-spin 1s linear infinite;
        }
        @keyframes guest-spin {
          to {
            transform: rotate(360deg);
          }
        }

        /* ── Grand totals bar ─────────────────────────────────────────────── */
        .grand-totals {
          display: flex;
          gap: 12px;
          max-width: 920px;
          margin: 0 auto 16px;
        }
        .grand-total-field {
          flex: 1;
          display: flex;
          align-items: center;
          justify-content: center;
          gap: 8px;
          padding: 10px 14px;
          background: #fff;
          border: 1px solid var(--guest-border);
          border-radius: 8px;
        }
        .grand-total-label {
          font-size: 13px;
          font-weight: 600;
          color: var(--guest-text-secondary);
        }
        .grand-total-value {
          font-size: 20px;
          font-weight: 700;
          color: var(--guest-accent);
        }
        @media (max-width: 640px) {
          .grand-totals {
            flex-direction: column;
          }
        }

        /* ── The sheet ────────────────────────────────────────────────────── */
        .sheet {
          max-width: 920px;
          margin: 0 auto;
          background: #fff;
          border: 1.5px solid var(--guest-accent);
          padding: 28px 28px 20px;
        }
        .sheet-header {
          display: flex;
          align-items: baseline;
          justify-content: space-between;
          gap: 12px;
        }
        .sheet-title {
          font-family: var(--font-noto-serif-bengali), 'Noto Serif Bengali', serif;
          font-weight: 700;
          font-size: 26px;
          color: var(--guest-text);
          margin: 0;
        }
        .sheet-subtitle {
          font-size: 12px;
          color: var(--guest-text-secondary);
          white-space: nowrap;
        }
        .accent-rule {
          height: 2px;
          background: var(--guest-accent);
          margin: 8px 0 18px;
        }

        /* ── Village field ────────────────────────────────────────────────── */
        .village-field {
          display: flex;
          align-items: center;
          gap: 10px;
          margin-bottom: 18px;
        }
        .village-label {
          font-weight: 700;
          color: var(--guest-accent);
          font-size: 14px;
          white-space: nowrap;
        }
        .village-input {
          flex: 1;
          min-width: 0;
          font-family: inherit;
          font-size: 14px;
          color: var(--guest-text);
          border: none;
          border-bottom: 1.5px solid var(--guest-border);
          background: transparent;
          padding: 4px 2px;
          outline: none;
        }
        .village-input:focus {
          border-bottom-color: var(--guest-accent);
        }

        /* ── Summary row ──────────────────────────────────────────────────── */
        .summary-row {
          display: grid;
          grid-template-columns: repeat(3, 1fr);
          gap: 12px;
          margin-bottom: 20px;
        }
        .summary-field {
          display: flex;
          flex-direction: column;
          align-items: center;
          gap: 2px;
          padding: 8px 6px;
          border: 1px solid var(--guest-border);
          border-radius: 4px;
        }
        .summary-label {
          font-size: 12px;
          font-weight: 600;
          color: var(--guest-text-secondary);
        }
        .summary-value {
          font-size: 20px;
          font-weight: 700;
          color: var(--guest-accent);
        }

        /* ── Table ────────────────────────────────────────────────────────── */
        .table-scroll {
          overflow-x: auto;
          border: 1px solid var(--guest-border);
        }
        .guest-table {
          width: 100%;
          min-width: 680px;
          border-collapse: collapse;
          table-layout: fixed;
          font-size: 12.5px;
        }
        col.col-serial { width: 8%; }
        col.col-name { width: 32%; }
        col.col-relation { width: 17%; }
        col.col-count { width: 8%; }
        col.col-phone { width: 18%; }
        col.col-card { width: 9%; }
        col.col-attend { width: 9%; }
        col.col-actions { width: 34px; }

        .guest-table thead th {
          background: var(--guest-accent);
          color: #fff;
          font-weight: 600;
          font-size: 11.5px;
          text-align: left;
          padding: 7px 6px;
          white-space: nowrap;
        }
        .th-with-check {
          display: flex;
          flex-direction: column;
          align-items: center;
          gap: 4px;
        }
        .th-with-check .checkbox-visual input[type='checkbox'] {
          border-color: #fff;
        }
        .guest-table th.col-serial,
        .guest-table td.col-serial,
        .guest-table th.col-count,
        .guest-table td.col-count,
        .guest-table th.col-card,
        .guest-table td.col-card,
        .guest-table th.col-attend,
        .guest-table td.col-attend {
          text-align: center;
        }
        .guest-table tbody td {
          height: 36px;
          padding: 0 6px;
          border-bottom: 1px solid var(--guest-border);
          border-right: 1px solid var(--guest-divider);
          vertical-align: middle;
        }
        .guest-table tbody td:last-child,
        .guest-table thead th:last-child {
          border-right: none;
        }
        .print-only-row {
          display: none;
        }

        .cell-input {
          width: 100%;
          border: none;
          background: transparent;
          font-family: inherit;
          font-size: 12.5px;
          color: var(--guest-text);
          padding: 2px 2px;
          outline: none;
        }
        .cell-input:focus {
          background: rgba(163, 25, 31, 0.07);
          border-radius: 2px;
        }
        .count-input {
          text-align: center;
        }
        .relation-cell {
          display: flex;
          align-items: center;
          gap: 4px;
        }
        .relation-input {
          flex: 1;
          min-width: 0;
        }
        .side-toggle {
          display: inline-flex;
          flex-shrink: 0;
          border: 1px solid var(--guest-border);
          border-radius: 3px;
          overflow: hidden;
        }
        .side-btn {
          font-family: inherit;
          font-size: 9px;
          line-height: 1.5;
          padding: 1px 5px;
          border: none;
          background: #fff;
          color: var(--guest-text-secondary);
          cursor: pointer;
        }
        .side-btn + .side-btn {
          border-left: 1px solid var(--guest-border);
        }
        .side-btn.active {
          background: var(--guest-accent);
          color: #fff;
        }

        .checkbox-visual input[type='checkbox'] {
          appearance: none;
          -webkit-appearance: none;
          width: 15px;
          height: 15px;
          margin: 0;
          border: 1.3px solid var(--guest-text-secondary);
          border-radius: 2px;
          background: #fff;
          position: relative;
          cursor: pointer;
          vertical-align: middle;
        }
        .checkbox-visual input[type='checkbox']:checked {
          border-color: var(--guest-accent);
          background: var(--guest-accent);
        }
        .checkbox-visual input[type='checkbox']:checked::after {
          content: '';
          position: absolute;
          left: 4px;
          top: 1px;
          width: 4px;
          height: 8px;
          border: solid #fff;
          border-width: 0 2px 2px 0;
          transform: rotate(45deg);
        }
        .checkbox-visual-static {
          display: inline-block;
          width: 15px;
          height: 15px;
          border: 1.3px solid var(--guest-text-secondary);
          border-radius: 2px;
          background: #fff;
        }

        .row-delete {
          display: inline-flex;
          align-items: center;
          justify-content: center;
          width: 24px;
          height: 24px;
          border: none;
          background: transparent;
          color: var(--guest-text-secondary);
          cursor: pointer;
          border-radius: 4px;
        }
        .row-delete:hover {
          color: var(--guest-accent);
          background: rgba(163, 25, 31, 0.08);
        }

        /* ── Below table ──────────────────────────────────────────────────── */
        .below-table {
          display: flex;
          align-items: center;
          justify-content: space-between;
          flex-wrap: wrap;
          gap: 10px;
          margin-top: 14px;
        }
        .add-row-btn {
          display: inline-flex;
          align-items: center;
          gap: 6px;
          font-family: inherit;
          font-size: 13px;
          font-weight: 600;
          color: var(--guest-accent);
          background: #fff;
          border: 1.3px solid var(--guest-accent);
          border-radius: 5px;
          padding: 7px 14px;
          cursor: pointer;
        }
        .add-row-btn:hover {
          background: var(--guest-accent);
          color: #fff;
        }
        .table-stats {
          display: flex;
          gap: 18px;
          font-size: 12.5px;
          color: var(--guest-text-secondary);
        }
        .table-stats strong {
          color: var(--guest-text);
        }

        .footer-note {
          margin: 18px 0 0;
          font-size: 11.5px;
          color: var(--guest-text-secondary);
        }

        /* ── Mobile ───────────────────────────────────────────────────────── */
        @media (max-width: 640px) {
          .sheet {
            padding: 18px 14px 16px;
          }
          .sheet-header {
            flex-direction: column;
            align-items: flex-start;
            gap: 4px;
          }
          .summary-row {
            grid-template-columns: 1fr;
          }
          .village-field {
            flex-direction: column;
            align-items: stretch;
          }
          .toolbar {
            justify-content: flex-start;
          }
        }

        /* ── Print ────────────────────────────────────────────────────────── */
        @media print {
          .no-print {
            display: none !important;
          }
          .print-only {
            display: inline !important;
          }
          .print-only-row {
            display: table-row !important;
          }
          .guest-page-outer {
            background: #fff;
            padding: 0;
            min-height: 0;
          }
          .sheet {
            max-width: none;
            margin: 0;
            border: 1.5px solid var(--guest-accent);
            padding: 10px 14px;
          }
          .guest-table {
            min-width: 0;
          }
          .cell-input,
          .village-input {
            color: #000;
          }
          .guest-table tbody td {
            height: 36px;
          }
          .side-toggle {
            display: none;
          }
        }
      `}</style>
    </div>
  );
}
