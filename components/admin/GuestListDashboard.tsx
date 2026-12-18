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
import { Plus, Trash2, Printer, Loader2, Check, Globe, AlertTriangle, FileDown, FileJson, Users, CreditCard, Pencil, X, Search, Strikethrough, Layers } from 'lucide-react';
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
  attendingCount: number; // কতজন আসবেন
  cancelled?: boolean; // কাটা হয়েছে (গণনা থেকে বাদ)
}

interface VillageSummary {
  id: string;
  name: string;
  guests: GuestRow[];
}

type SaveStatus = 'idle' | 'saving' | 'saved' | 'error';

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
    attendingCount: 0,
    cancelled: false,
  };
}

// ─── Translations ───────────────────────────────────────────────────────────────
const TRANSLATIONS = {
  bn: {
    pageTitle: 'অতিথি তালিকা',
    pageSubtitle: 'বিয়ের পরিকল্পনা খাতা · ৫',
    switchLangTo: 'English',
    villageSelectLabel: 'গ্রাম নির্বাচন করুন',
    villageSearchPlaceholder: 'গ্রাম খুঁজুন...',
    noVillagesFound: 'কোনো গ্রাম পাওয়া যায়নি।',
    newVillage: 'নতুন গ্রাম',
    newVillagePlaceholder: 'নতুন গ্রামের নাম',
    create: 'তৈরি করুন',
    cancel: 'বাতিল',
    editVillageName: 'গ্রামের নাম সম্পাদনা করুন',
    confirmRenameVillage: 'নাম সংরক্ষণ করুন',
    deleteVillage: 'এই গ্রাম মুছুন',
    deleteVillageConfirm: (name: string) =>
      `"${name}" তালিকাটি পুরোপুরি মুছে ফেলতে চান? এটি ফিরিয়ে আনা যাবে না।`,
    defaultVillageFallback: 'এই গ্রাম',
    deleteGuestConfirm: (name: string) => `"${name}" কে তালিকা থেকে মুছে ফেলতে চান?`,
    unnamedGuestFallback: 'এই অতিথি',
    defaultVillageName: 'নতুন গ্রাম',
    unnamedVillage: '(নামহীন গ্রাম)',
    print: 'প্রিন্ট করুন',
    printAll: 'সব প্রিন্ট করুন',
    saving: 'সংরক্ষণ হচ্ছে...',
    saved: 'সংরক্ষিত হয়েছে',
    saveFailed: 'সংরক্ষণ ব্যর্থ হয়েছে, আবার চেষ্টা করুন',
    villageLabel: 'গ্রামের নাম',
    villagePlaceholder: 'গ্রামের নাম লিখুন',
    groomSide: 'বরপক্ষ',
    brideSide: 'কনেপক্ষ',
    totalGuests: 'মোট অতিথি',
    colSerial: 'ক্রম',
    colName: 'নাম',
    colCount: 'জন',
    colCard: 'কার্ড',
    colAttend: 'আসবেন',
    colAttendCount: 'কতজন আসবেন',
    colActionsSr: 'কার্যক্রম',
    srName: 'নাম',
    srCount: 'জন',
    srCard: 'কার্ড দেওয়া হয়েছে',
    srAttend: 'আসবেন',
    srAttendCount: 'কতজন আসবেন',
    cutRowAria: 'এই অতিথির সারি কাটুন',
    uncutRowAria: 'এই অতিথির কাটা দাগ সরান',
    deleteRowAria: 'এই অতিথি মুছুন',
    addGuest: 'অতিথি যোগ করুন',
    cardsGivenLabel: 'কার্ড দেওয়া হয়েছে',
    attendingLabel: 'আসবেন বলে নিশ্চিত',
    attendingCountLabel: 'মোট কতজন আসবেন',
    footerNote: 'আরও অতিথির জন্য এই পাতাটি একাধিকবার প্রিন্ট করুন।',
    loading: 'লোড হচ্ছে...',
    grandTotalGuests: 'সর্বমোট তালিকা',
    grandTotalCards: 'সর্বমোট কার্ড',
    grandTotalAttending: 'সর্বমোট আসবেন',
    selectAllCard: 'সব কার্ড নির্বাচন করুন',
    selectAllAttend: 'সবাইকে আসবেন হিসেবে চিহ্নিত করুন',
    exportExcel: 'এক্সেল ডাউনলোড',
    exportJson: 'JSON ডাউনলোড',
    confirm: 'নিশ্চিত করুন',
  },
  en: {
    pageTitle: 'Guest List',
    pageSubtitle: 'Wedding Planning Notebook · 5',
    switchLangTo: 'বাংলা',
    villageSelectLabel: 'Select village',
    villageSearchPlaceholder: 'Search villages...',
    noVillagesFound: 'No villages found.',
    newVillage: 'New Village',
    newVillagePlaceholder: 'New village name',
    create: 'Create',
    cancel: 'Cancel',
    editVillageName: 'Edit village name',
    confirmRenameVillage: 'Save name',
    deleteVillage: 'Delete this village',
    deleteVillageConfirm: (name: string) =>
      `Permanently delete the "${name}" list? This cannot be undone.`,
    defaultVillageFallback: 'this village',
    deleteGuestConfirm: (name: string) => `Remove "${name}" from the list?`,
    unnamedGuestFallback: 'this guest',
    defaultVillageName: 'New Village',
    unnamedVillage: '(Unnamed village)',
    print: 'Print',
    printAll: 'Print All',
    saving: 'Saving...',
    saved: 'Saved',
    saveFailed: 'Save failed — try again',
    villageLabel: 'Village Name',
    villagePlaceholder: 'Enter village name',
    groomSide: "Groom's Side",
    brideSide: "Bride's Side",
    totalGuests: 'Total Guests',
    colSerial: 'No.',
    colName: 'Name',
    colCount: 'Count',
    colCard: 'Card',
    colAttend: 'Attending',
    colAttendCount: 'Attending Count',
    colActionsSr: 'Actions',
    srName: 'Name',
    srCount: 'Count',
    srCard: 'Invitation card given',
    srAttend: 'Attending',
    srAttendCount: 'How many attending',
    cutRowAria: 'Cross out this guest',
    uncutRowAria: 'Restore this guest',
    deleteRowAria: 'Delete this guest',
    addGuest: 'Add Guest',
    cardsGivenLabel: 'Cards given',
    attendingLabel: 'Confirmed attending',
    attendingCountLabel: 'Total attending count',
    footerNote: 'Print this page multiple times for more guests.',
    loading: 'Loading...',
    grandTotalGuests: 'Total List Count',
    grandTotalCards: 'Total Card Count',
    grandTotalAttending: 'Total Confirmed Attending',
    selectAllCard: 'Select all cards',
    selectAllAttend: 'Mark all as attending',
    exportExcel: 'Export Excel',
    exportJson: 'Download JSON',
    confirm: 'Confirm',
  },
} as const;

// ─── Confirm modal (replaces native window.confirm) ────────────────────────────
function GuestConfirmModal({
  message,
  confirmLabel,
  cancelLabel,
  onConfirm,
  onCancel,
}: {
  message: string;
  confirmLabel: string;
  cancelLabel: string;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  return (
    <div className="no-print fixed inset-0 z-50 flex items-center justify-center p-4">
      <div className="absolute inset-0 bg-black/80 backdrop-blur-sm" onClick={onCancel} />
      <div className="relative z-10 glass-panel rounded-2xl p-6 max-w-sm w-full border border-white/10">
        <div className="flex items-start gap-3 mb-6">
          <AlertTriangle size={18} className="text-[#d4af37] flex-shrink-0 mt-0.5" />
          <p className="text-sm text-white/80 leading-relaxed">{message}</p>
        </div>
        <div className="flex gap-3">
          <button
            type="button"
            onClick={onCancel}
            className="flex-1 py-2.5 rounded-xl border border-white/10 text-white/60 text-sm hover:bg-white/5 transition-colors"
          >
            {cancelLabel}
          </button>
          <button
            type="button"
            onClick={onConfirm}
            className="flex-1 py-2.5 rounded-xl bg-[#d4af37] text-black font-bold text-sm hover:brightness-110 transition-all"
          >
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}

export default function GuestListDashboard() {
  const [lang, setLang] = useState<Lang>('en');
  const t = TRANSLATIONS[lang];

  const [villages, setVillages] = useState<VillageSummary[]>([]);
  const [activeVillageId, setActiveVillageId] = useState<string | null>(null);
  const [villageName, setVillageName] = useState('');
  const [guests, setGuests] = useState<GuestRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [saveStatus, setSaveStatus] = useState<SaveStatus>('idle');
  const [newVillageDraft, setNewVillageDraft] = useState('');
  const [showNewVillageInput, setShowNewVillageInput] = useState(false);
  const [editingVillageId, setEditingVillageId] = useState<string | null>(null);
  const [editingVillageDraft, setEditingVillageDraft] = useState('');
  const [villageSearch, setVillageSearch] = useState('');
  const [printAllMode, setPrintAllMode] = useState(false);
  const [confirmModal, setConfirmModal] = useState<{ message: string; onConfirm: () => void | Promise<void> } | null>(null);

  const hasSeededDefault = useRef(false);
  const tRef = useRef(t);
  useEffect(() => {
    tRef.current = t;
  }, [t]);

  // Counts in-flight writes to this village's doc, so the Firestore listener
  // (created once per village, not re-created on every keystroke) can skip
  // applying a snapshot while a local edit is still being written — avoiding
  // a stale echo clobbering text the user is still typing.
  const pendingWritesRef = useRef(0);

  // Tracks the in-flight "create village" write per id, so an autosave fired
  // immediately after creating (e.g. Add Guest clicked right away) waits for
  // the doc to actually exist before merging guests into it — otherwise the
  // two writes can land out of order and the create overwrites the guest.
  const villageCreationRef = useRef<Map<string, Promise<unknown>>>(new Map());

  const formatNum = useCallback((n: number) => (lang === 'bn' ? toBengaliDigits(n) : String(Number.isFinite(n) ? Math.trunc(n) : 0)), [lang]);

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

      // Default to the village with the most guests (matches the chip
      // order, which is sorted by guest count) rather than list[0], which
      // would just be whichever village sorts first alphabetically.
      setActiveVillageId((prev) => {
        if (prev && list.some((v) => v.id === prev)) return prev;
        const withCounts = list.map((v) => ({
          id: v.id,
          count: v.guests.reduce((sum, g) => sum + (g.cancelled ? 0 : Number(g.count) || 0), 0),
        }));
        const top = withCounts.reduce((best, cur) => (cur.count > best.count ? cur : best), withCounts[0]);
        return top.id;
      });
    });
    return () => unsub();
  }, []);

  // ── Subscribe to the active village document ────────────────────────────────
  // Skips applying an incoming snapshot while a local write is still in
  // flight, so a remote update (e.g. this page's own autosave echoing back,
  // or another tab) never clobbers text the user is still typing.
  useEffect(() => {
    if (!activeVillageId) return;
    const unsub = onSnapshot(doc(db, 'guestVillages', activeVillageId), (snap) => {
      if (pendingWritesRef.current > 0) return;
      const data = snap.data();
      setVillageName((data?.name as string) ?? '');
      const loadedGuests = Array.isArray(data?.guests) ? (data!.guests as GuestRow[]) : [];
      setGuests(loadedGuests);
    });
    return () => unsub();
  }, [activeVillageId]);

  // Autosaves the full guest list for the active village — called after every
  // edit (name, count, checkboxes, add/remove row) so there is never a
  // manual "Save" step, matching the other admin tabs.
  const persistGuests = useCallback(async (nextGuests: GuestRow[]) => {
    if (!activeVillageId) return;
    pendingWritesRef.current += 1;
    setSaveStatus('saving');
    try {
      // If this village's doc is still being created, wait for that write to
      // land first so it can't race ahead of (and erase) this guest update.
      await villageCreationRef.current.get(activeVillageId);
      await setDoc(
        doc(db, 'guestVillages', activeVillageId),
        { guests: nextGuests, updatedAt: serverTimestamp() },
        { merge: true }
      );
      setSaveStatus('saved');
      setTimeout(() => setSaveStatus((s) => (s === 'saved' ? 'idle' : s)), 1500);
    } catch {
      setSaveStatus('error');
      setTimeout(() => setSaveStatus((s) => (s === 'error' ? 'idle' : s)), 3000);
    } finally {
      pendingWritesRef.current -= 1;
    }
  }, [activeVillageId]);

  // ── Derived totals ───────────────────────────────────────────────────────────
  const totals = useMemo(() => {
    let bor = 0;
    let kone = 0;
    let total = 0;
    let cards = 0;
    let attending = 0;
    let attendingCount = 0;
    for (const g of guests) {
      if (g.cancelled) continue;
      const c = Number(g.count) || 0;
      total += c;
      if (g.side === 'kone') kone += c;
      else bor += c;
      if (g.cardGiven) cards += 1;
      if (g.attending) attending += 1;
      attendingCount += Number(g.attendingCount) || 0;
    }
    return { bor, kone, total, cards, attending, attendingCount };
  }, [guests]);

  // ── Grand totals across every village ───────────────────────────────────────
  // Uses the live (possibly-unsaved) local state for the active village, and the
  // last-saved Firestore snapshot for every other village.
  const grandTotals = useMemo(() => {
    let totalGuests = 0;
    let totalCards = 0;
    let totalAttendingCount = 0;
    for (const v of villages) {
      if (v.id === activeVillageId) {
        totalGuests += totals.total;
        totalCards += totals.cards;
        totalAttendingCount += totals.attendingCount;
        continue;
      }
      for (const g of v.guests) {
        if (g.cancelled) continue;
        totalGuests += Number(g.count) || 0;
        if (g.cardGiven) totalCards += 1;
        totalAttendingCount += Number(g.attendingCount) || 0;
      }
    }
    return { totalGuests, totalCards, totalAttendingCount };
  }, [villages, activeVillageId, totals]);

  // The active village's guests can be live (unsaved-to-cache) local state;
  // every other village uses its last-saved snapshot.
  const villageGuestCount = useCallback((v: VillageSummary) => {
    const guestList = v.id === activeVillageId ? guests : v.guests;
    return guestList.reduce((sum, g) => sum + (g.cancelled ? 0 : Number(g.count) || 0), 0);
  }, [activeVillageId, guests]);

  const filteredVillages = useMemo(() => {
    const q = villageSearch.trim().toLowerCase();
    const list = q ? villages.filter((v) => v.name.toLowerCase().includes(q)) : villages;
    return [...list].sort((a, b) => villageGuestCount(b) - villageGuestCount(a));
  }, [villages, villageSearch, villageGuestCount]);

  // "Print All" prints every village, not just the active one or the
  // currently-filtered chips — always the full list, sorted the same way.
  const villagesForPrintAll = useMemo(() => {
    return [...villages]
      .map((v) => ({
        id: v.id,
        name: v.id === activeVillageId ? villageName : v.name,
        guests: v.id === activeVillageId ? guests : v.guests,
      }))
      .sort((a, b) => villageGuestCount(b) - villageGuestCount(a));
  }, [villages, activeVillageId, villageName, guests, villageGuestCount]);

  // Flips to true, waits a tick for the print-all sheets to mount, opens the
  // print dialog, then flips back once the user closes it.
  useEffect(() => {
    if (!printAllMode) return;
    const id = requestAnimationFrame(() => window.print());
    const handleAfterPrint = () => setPrintAllMode(false);
    window.addEventListener('afterprint', handleAfterPrint);
    return () => {
      cancelAnimationFrame(id);
      window.removeEventListener('afterprint', handleAfterPrint);
    };
  }, [printAllMode]);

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
        if (g.cancelled) continue;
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
        Status: g.cancelled ? 'Cut' : 'Active',
      }));
      const sheet = XLSX.utils.json_to_sheet(rows);
      XLSX.utils.book_append_sheet(wb, sheet, uniqueSheetName(v.name, usedSheetNames));
    }

    XLSX.writeFile(wb, 'Guest List.xlsx');
  }, [villages, activeVillageId, villageName, guests, grandTotals]);

  // ── Download every village as a single JSON file ─────────────────────────────
  const handleExportJson = useCallback(() => {
    const villageData = villages.map((v) => ({
      id: v.id,
      name: v.id === activeVillageId ? villageName : v.name,
      guests: v.id === activeVillageId ? guests : v.guests,
    }));

    const payload = {
      exportedAt: new Date().toISOString(),
      villages: villageData,
    };

    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'Guest List.json';
    link.click();
    URL.revokeObjectURL(url);
  }, [villages, activeVillageId, villageName, guests]);

  const updateGuest = useCallback((id: string, patch: Partial<GuestRow>) => {
    const next = guests.map((g) => (g.id === id ? { ...g, ...patch } : g));
    setGuests(next);
    persistGuests(next);
  }, [guests, persistGuests]);

  const activeGuests = guests.filter((g) => !g.cancelled);
  const allCardsGiven = activeGuests.length > 0 && activeGuests.every((g) => g.cardGiven);
  const allAttending = activeGuests.length > 0 && activeGuests.every((g) => g.attending);

  const setAllCardGiven = useCallback((checked: boolean) => {
    const next = guests.map((g) => (g.cancelled ? g : { ...g, cardGiven: checked }));
    setGuests(next);
    persistGuests(next);
  }, [guests, persistGuests]);

  const setAllAttending = useCallback((checked: boolean) => {
    const next = guests.map((g) => (g.cancelled ? g : { ...g, attending: checked }));
    setGuests(next);
    persistGuests(next);
  }, [guests, persistGuests]);

  const addGuest = useCallback(() => {
    const next = [...guests, newGuestRow()];
    setGuests(next);
    persistGuests(next);
  }, [guests, persistGuests]);

  const removeGuest = useCallback((id: string, name: string) => {
    setConfirmModal({
      message: t.deleteGuestConfirm(name.trim() || t.unnamedGuestFallback),
      onConfirm: () => {
        const next = guests.filter((g) => g.id !== id);
        setGuests(next);
        persistGuests(next);
      },
    });
  }, [t, guests, persistGuests]);

  const handleSwitchVillage = (id: string) => {
    if (id === activeVillageId) return;
    // Seed local state from the already-cached village list immediately —
    // autosave means a mutator (addGuest, updateGuest, …) could otherwise
    // fire on the OLD village's guests before the new doc's snapshot
    // arrives, silently writing stale data into the newly selected village.
    const target = villages.find((v) => v.id === id);
    setGuests(target ? target.guests : []);
    setVillageName(target ? target.name : '');
    setSaveStatus('idle');
    setActiveVillageId(id);
  };

  const handleCreateVillage = () => {
    const name = newVillageDraft.trim();
    if (!name) return;
    const id = makeId();

    // Kick off the create write but don't block the UI switch on it — an
    // autosave fired immediately after (e.g. Add Guest clicked right away)
    // awaits this same promise via villageCreationRef before writing, so the
    // two writes can never land out of order.
    const creation = setDoc(doc(db, 'guestVillages', id), {
      name,
      guests: [],
      updatedAt: serverTimestamp(),
    });
    villageCreationRef.current.set(id, creation);
    creation.finally(() => {
      if (villageCreationRef.current.get(id) === creation) villageCreationRef.current.delete(id);
    });

    setNewVillageDraft('');
    setShowNewVillageInput(false);
    // Seed local state synchronously (see handleSwitchVillage) so an
    // immediate Add Guest can't write stale guests from whatever village
    // was active before.
    setGuests([]);
    setVillageName(name);
    setSaveStatus('idle');
    setActiveVillageId(id);
  };

  const startEditingVillageName = (v: VillageSummary) => {
    setEditingVillageId(v.id);
    setEditingVillageDraft(v.id === activeVillageId ? villageName : v.name);
  };

  const commitVillageRename = async () => {
    if (!editingVillageId) return;
    const name = editingVillageDraft.trim();
    const id = editingVillageId;
    setEditingVillageId(null);
    if (!name) return;
    await setDoc(doc(db, 'guestVillages', id), { name, updatedAt: serverTimestamp() }, { merge: true });
    if (id === activeVillageId) setVillageName(name);
  };

  const handleDeleteVillage = () => {
    if (!activeVillageId) return;
    const id = activeVillageId;
    setConfirmModal({
      message: t.deleteVillageConfirm(villageName || t.defaultVillageFallback),
      onConfirm: async () => {
        await deleteDoc(doc(db, 'guestVillages', id));
        setActiveVillageId(null);
        setVillageName('');
        setGuests([]);
        setSaveStatus('idle');
      },
    });
  };

  const handlePrint = () => {
    window.print();
  };

  const handlePrintAll = () => {
    setPrintAllMode(true);
  };

  const printFillerCount = Math.max(0, MIN_PRINT_ROWS - guests.length);

  if (loading) {
    return (
      <div className="flex items-center justify-center min-h-[60vh] gap-3 text-white/40">
        <Loader2 size={20} className="animate-spin" /> {t.loading}
      </div>
    );
  }

  return (
    <div className="guest-page-outer">
      {confirmModal && (
        <GuestConfirmModal
          message={confirmModal.message}
          confirmLabel={t.confirm}
          cancelLabel={t.cancel}
          onConfirm={async () => {
            await confirmModal.onConfirm();
            setConfirmModal(null);
          }}
          onCancel={() => setConfirmModal(null)}
        />
      )}

      {/* Page header — hidden entirely when printing. */}
      <div className="no-print max-w-7xl mx-auto mb-6">
        <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4 mb-6">
          <div>
            <p className="text-[10px] tracking-[0.25em] uppercase text-[#d4af37]/70 mb-1 flex items-center gap-2">
              <Users size={10} /> {t.pageSubtitle}
            </p>
            <h1 className="font-serif text-3xl md:text-4xl text-white">{t.pageTitle}</h1>
          </div>
          <div className="flex items-center gap-2 flex-wrap justify-end">
            <button
              type="button"
              onClick={() => setLang((l) => (l === 'bn' ? 'en' : 'bn'))}
              className="flex items-center gap-1.5 px-3 py-2 rounded-xl border border-white/10 text-white/50 text-xs hover:border-[#d4af37]/30 transition-all"
            >
              <Globe size={13} /> {t.switchLangTo}
            </button>
            <button
              type="button"
              onClick={handlePrint}
              className="flex items-center gap-1.5 px-3 py-2 rounded-xl border border-white/10 text-white/50 text-xs hover:border-white/20 transition-all"
            >
              <Printer size={13} /> {t.print}
            </button>
            <button
              type="button"
              onClick={handlePrintAll}
              className="flex items-center gap-1.5 px-3 py-2 rounded-xl border border-white/10 text-white/50 text-xs hover:border-white/20 transition-all"
            >
              <Layers size={13} /> {t.printAll}
            </button>
            <button
              type="button"
              onClick={handleExportExcel}
              className="flex items-center gap-1.5 px-3 py-2 rounded-xl border border-white/10 text-white/50 text-xs hover:border-white/20 transition-all"
            >
              <FileDown size={13} /> {t.exportExcel}
            </button>
            <button
              type="button"
              onClick={handleExportJson}
              className="flex items-center gap-1.5 px-3 py-2 rounded-xl border border-white/10 text-white/50 text-xs hover:border-white/20 transition-all"
            >
              <FileJson size={13} /> {t.exportJson}
            </button>
          </div>
        </div>

        {/* Village selector + save bar */}
        <div className="glass-panel rounded-2xl border border-white/8 p-4 flex flex-col gap-3">
          {/* Village chips — horizontally scrollable */}
          <div className="flex items-center gap-3 min-w-0">
            <span className="text-xs text-white/40 whitespace-nowrap">{t.villageSelectLabel}</span>
            <div className="relative flex-shrink-0">
              <Search size={12} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-white/30" />
              <input
                type="text"
                value={villageSearch}
                onChange={(e) => setVillageSearch(e.target.value)}
                placeholder={t.villageSearchPlaceholder}
                className="w-36 sm:w-44 bg-white/5 border border-white/10 rounded-lg pl-7 pr-2.5 py-1.5 text-xs text-white outline-none focus:border-[#d4af37]/40 placeholder:text-white/30"
              />
            </div>
            <div className="flex-1 min-w-0 overflow-x-auto village-chip-scroll">
              <div className="flex items-center gap-2 w-max pb-1">
                {filteredVillages.length === 0 && (
                  <span className="text-xs text-white/30 whitespace-nowrap px-1">{t.noVillagesFound}</span>
                )}
                {filteredVillages.map((v) => {
                  const isActive = v.id === activeVillageId;
                  const count = villageGuestCount(v);

                  if (editingVillageId === v.id) {
                    return (
                      <div
                        key={v.id}
                        className="flex items-center gap-1 pl-3 pr-1.5 py-1.5 rounded-full border border-[#d4af37]/50 bg-[#d4af37]/10"
                      >
                        <input
                          autoFocus
                          type="text"
                          value={editingVillageDraft}
                          onChange={(e) => setEditingVillageDraft(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') commitVillageRename();
                            if (e.key === 'Escape') setEditingVillageId(null);
                          }}
                          className="bg-transparent outline-none text-xs text-white w-28"
                        />
                        <button
                          type="button"
                          onClick={commitVillageRename}
                          aria-label={t.confirmRenameVillage}
                          className="p-1 rounded-full text-emerald-400 hover:bg-white/10"
                        >
                          <Check size={12} />
                        </button>
                        <button
                          type="button"
                          onClick={() => setEditingVillageId(null)}
                          aria-label={t.cancel}
                          className="p-1 rounded-full text-white/40 hover:bg-white/10"
                        >
                          <X size={12} />
                        </button>
                      </div>
                    );
                  }

                  return (
                    <div
                      key={v.id}
                      className={`flex items-center gap-1 pl-3 pr-1.5 py-1.5 rounded-full border text-xs whitespace-nowrap transition-all ${
                        isActive
                          ? 'border-[#d4af37]/50 bg-[#d4af37]/15 text-[#d4af37]'
                          : 'border-white/10 text-white/50 hover:border-white/20 hover:text-white/70'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => handleSwitchVillage(v.id)}
                        className="flex items-center gap-1.5"
                      >
                        {v.name}
                        <span
                          className={`text-[10px] font-mono px-1.5 py-0.5 rounded-full ${
                            isActive ? 'bg-[#d4af37]/20' : 'bg-white/10'
                          }`}
                        >
                          {formatNum(count)}
                        </span>
                      </button>
                      <button
                        type="button"
                        onClick={() => startEditingVillageName(v)}
                        aria-label={t.editVillageName}
                        className="p-1 rounded-full opacity-60 hover:opacity-100 hover:bg-white/10"
                      >
                        <Pencil size={11} />
                      </button>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-3">
          {!showNewVillageInput ? (
            <button
              type="button"
              onClick={() => setShowNewVillageInput(true)}
              className="flex items-center gap-1.5 px-3 py-2 rounded-xl border border-white/10 text-white/50 text-xs hover:border-white/20 transition-all"
            >
              <Plus size={13} /> {t.newVillage}
            </button>
          ) : (
            <div className="flex items-center gap-2">
              <label htmlFor="new-village-input" className="sr-only">
                {t.newVillagePlaceholder}
              </label>
              <input
                id="new-village-input"
                type="text"
                autoFocus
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
                className="bg-white/5 border border-white/10 rounded-lg px-3 py-2 text-xs text-white outline-none focus:border-[#d4af37]/40 min-w-[160px]"
              />
              <button
                type="button"
                onClick={handleCreateVillage}
                className="px-3 py-2 rounded-xl border border-white/10 text-white/50 text-xs hover:border-white/20 transition-all"
              >
                {t.create}
              </button>
              <button
                type="button"
                onClick={() => {
                  setShowNewVillageInput(false);
                  setNewVillageDraft('');
                }}
                className="px-3 py-2 rounded-xl border border-white/10 text-white/30 text-xs hover:text-white/50 transition-all"
              >
                {t.cancel}
              </button>
            </div>
          )}

          <div className="flex-1" />

          <span
            className={`inline-flex items-center gap-1.5 text-[11px] min-h-[16px] ${
              saveStatus === 'error' ? 'text-red-400' : 'text-white/40'
            }`}
          >
            {saveStatus === 'saving' && (
              <>
                <Loader2 size={13} className="animate-spin" /> {t.saving}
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

          {villages.length > 1 && (
            <button
              type="button"
              onClick={handleDeleteVillage}
              className="flex items-center gap-1.5 px-3 py-2 rounded-xl border border-red-400/20 text-red-400/60 text-xs hover:border-red-400/40 hover:text-red-400 transition-all"
            >
              <Trash2 size={13} /> {t.deleteVillage}
            </button>
          )}
          </div>
        </div>
      </div>

      {/* Grand totals across every village + current village's stats — hidden when printing. */}
      <div className="no-print max-w-7xl mx-auto grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3 mb-6">
        <div className="glass-panel rounded-2xl p-4 border border-white/8">
          <div className="flex items-center justify-between mb-2">
            <span className="text-[9px] uppercase tracking-widest text-white/40">{t.grandTotalGuests}</span>
            <Users size={14} className="text-[#d4af37]/60" />
          </div>
          <p className="text-xl font-light text-white">{formatNum(grandTotals.totalGuests)}</p>
        </div>
        <div className="glass-panel rounded-2xl p-4 border border-white/8">
          <div className="flex items-center justify-between mb-2">
            <span className="text-[9px] uppercase tracking-widest text-white/40">{t.grandTotalCards}</span>
            <CreditCard size={14} className="text-emerald-400/60" />
          </div>
          <p className="text-xl font-light text-emerald-400">{formatNum(grandTotals.totalCards)}</p>
        </div>
        <div className="glass-panel rounded-2xl p-4 border border-white/8">
          <div className="flex items-center justify-between mb-2">
            <span className="text-[9px] uppercase tracking-widest text-white/40">{t.grandTotalAttending}</span>
            <Check size={14} className="text-emerald-400/60" />
          </div>
          <p className="text-xl font-light text-emerald-400">{formatNum(grandTotals.totalAttendingCount)}</p>
        </div>
        <div className="glass-panel rounded-2xl p-4 border border-white/8">
          <div className="flex items-center justify-between mb-2">
            <span className="text-[9px] uppercase tracking-widest text-white/40">{t.groomSide}</span>
            <Users size={14} className="text-[#d4af37]/60" />
          </div>
          <p className="text-xl font-light text-[#d4af37]">{formatNum(totals.bor)}</p>
        </div>
        <div className="glass-panel rounded-2xl p-4 border border-white/8">
          <div className="flex items-center justify-between mb-2">
            <span className="text-[9px] uppercase tracking-widest text-white/40">{t.cardsGivenLabel}</span>
            <CreditCard size={14} className="text-[#d4af37]/60" />
          </div>
          <p className="text-xl font-light text-[#d4af37]">{formatNum(totals.cards)}</p>
        </div>
        <div className="glass-panel rounded-2xl p-4 border border-white/8">
          <div className="flex items-center justify-between mb-2">
            <span className="text-[9px] uppercase tracking-widest text-white/40">{t.attendingLabel}</span>
            <Check size={14} className="text-[#d4af37]/60" />
          </div>
          <p className="text-xl font-light text-[#d4af37]">{formatNum(totals.attendingCount)}</p>
        </div>
      </div>

      {/* ── The printable sheet ────────────────────────────────────────────── */}
      {!printAllMode && (
      <div className="sheet guest-table-sheet">
        <p className="village-print-label print-only">
          <strong>{t.villageLabel}:</strong> {villageName}
        </p>
        <div className="table-scroll">
          <table className="guest-table">
            <colgroup>
              <col className="col-serial" />
              <col className="col-name" />
              <col className="col-count" />
              <col className="col-card" />
              <col className="col-attend" />
              <col className="col-attend-count" />
              <col className="col-actions no-print" />
            </colgroup>
            <thead>
              <tr>
                <th scope="col" className="col-serial">{t.colSerial}</th>
                <th scope="col" className="col-name">{t.colName}</th>
                <th scope="col" className="col-count">{t.colCount}</th>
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
                <th scope="col" className="col-attend-count">{t.colAttendCount}</th>
                <th scope="col" className="col-actions no-print">
                  <span className="sr-only">{t.colActionsSr}</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {guests.map((g, idx) => (
                <tr key={g.id} className={g.cancelled ? 'row-cancelled' : undefined}>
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
                  <td className="col-attend-count">
                    <label htmlFor={`attend-count-${g.id}`} className="sr-only">{t.srAttendCount}</label>
                    <input
                      id={`attend-count-${g.id}`}
                      type="number"
                      min={0}
                      className="cell-input count-input"
                      value={g.attendingCount ?? 0}
                      onChange={(e) => updateGuest(g.id, { attendingCount: Number(e.target.value) || 0 })}
                    />
                  </td>
                  <td className="col-actions no-print">
                    <div className="row-actions">
                      <button
                        type="button"
                        className={`row-cut ${g.cancelled ? 'is-cut' : ''}`}
                        aria-label={g.cancelled ? t.uncutRowAria : t.cutRowAria}
                        aria-pressed={!!g.cancelled}
                        title={g.cancelled ? t.uncutRowAria : t.cutRowAria}
                        onClick={() => updateGuest(g.id, { cancelled: !g.cancelled })}
                      >
                        <Strikethrough size={14} />
                      </button>
                      <button
                        type="button"
                        className="row-delete"
                        aria-label={t.deleteRowAria}
                        title={t.deleteRowAria}
                        onClick={() => removeGuest(g.id, g.name)}
                      >
                        <Trash2 size={14} />
                      </button>
                    </div>
                  </td>
                </tr>
              ))}

              {/* Print-only blank rows — guarantees at least 22 lines on a printed sheet */}
              {Array.from({ length: printFillerCount }).map((_, i) => (
                <tr key={`filler-${i}`} className="print-only-row">
                  <td className="col-serial">{formatNum(guests.length + i + 1)}</td>
                  <td className="col-name" />
                  <td className="col-count" />
                  <td className="col-card">
                    <span className="checkbox-visual-static" />
                  </td>
                  <td className="col-attend">
                    <span className="checkbox-visual-static" />
                  </td>
                  <td className="col-attend-count" />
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
            <span>{t.attendingLabel}: <strong>{formatNum(totals.attendingCount)}</strong></span>
          </div>
        </div>

        <p className="footer-note">{t.footerNote}</p>
      </div>
      )}

      {/* ── Print All: every village, one printed page each ─────────────────── */}
      {printAllMode && villagesForPrintAll.map((v, vIdx) => {
        const vGuests = v.guests;
        const vFillerCount = Math.max(0, MIN_PRINT_ROWS - vGuests.length);
        let vCards = 0;
        let vAttendingCount = 0;
        for (const g of vGuests) {
          if (g.cancelled) continue;
          if (g.cardGiven) vCards += 1;
          vAttendingCount += Number(g.attendingCount) || 0;
        }
        return (
          <div
            key={v.id}
            className={`sheet guest-table-sheet print-all-sheet${vIdx < villagesForPrintAll.length - 1 ? ' print-all-break' : ''}`}
          >
            <p className="village-print-label">
              <strong>{t.villageLabel}:</strong> {v.name}
            </p>
            <div className="table-scroll">
              <table className="guest-table">
                <colgroup>
                  <col className="col-serial" />
                  <col className="col-name" />
                  <col className="col-count" />
                  <col className="col-card" />
                  <col className="col-attend" />
                  <col className="col-attend-count" />
                </colgroup>
                <thead>
                  <tr>
                    <th scope="col" className="col-serial">{t.colSerial}</th>
                    <th scope="col" className="col-name">{t.colName}</th>
                    <th scope="col" className="col-count">{t.colCount}</th>
                    <th scope="col" className="col-card">{t.colCard}</th>
                    <th scope="col" className="col-attend">{t.colAttend}</th>
                    <th scope="col" className="col-attend-count">{t.colAttendCount}</th>
                  </tr>
                </thead>
                <tbody>
                  {vGuests.map((g, idx) => (
                    <tr key={g.id} className={g.cancelled ? 'row-cancelled' : undefined}>
                      <td className="col-serial">{formatNum(idx + 1)}</td>
                      <td className="col-name">{g.name}</td>
                      <td className="col-count">{formatNum(g.count)}</td>
                      <td className="col-card">
                        <span className={`checkbox-visual-static${g.cardGiven ? ' is-checked' : ''}`} />
                      </td>
                      <td className="col-attend">
                        <span className={`checkbox-visual-static${g.attending ? ' is-checked' : ''}`} />
                      </td>
                      <td className="col-attend-count">{formatNum(g.attendingCount ?? 0)}</td>
                    </tr>
                  ))}
                  {Array.from({ length: vFillerCount }).map((_, i) => (
                    <tr key={`filler-${i}`} className="print-only-row">
                      <td className="col-serial">{formatNum(vGuests.length + i + 1)}</td>
                      <td className="col-name" />
                      <td className="col-count" />
                      <td className="col-card">
                        <span className="checkbox-visual-static" />
                      </td>
                      <td className="col-attend">
                        <span className="checkbox-visual-static" />
                      </td>
                      <td className="col-attend-count" />
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="below-table">
              <div className="table-stats">
                <span>{t.cardsGivenLabel}: <strong>{formatNum(vCards)}</strong></span>
                <span>{t.attendingLabel}: <strong>{formatNum(vAttendingCount)}</strong></span>
              </div>
            </div>

            <p className="footer-note">{t.footerNote}</p>
          </div>
        );
      })}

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
          --guest-accent: #d4af37;
          --guest-text: #ffffff;
          --guest-text-secondary: rgba(255, 255, 255, 0.55);
          --guest-border: rgba(255, 255, 255, 0.1);
          --guest-divider: rgba(255, 255, 255, 0.08);
          padding: 24px 16px 48px;
          min-height: 100%;
        }
        .village-chip-scroll {
          scrollbar-width: none;
          -ms-overflow-style: none;
        }
        .village-chip-scroll::-webkit-scrollbar {
          display: none;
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

        /* ── The sheet ────────────────────────────────────────────────────── */
        .sheet {
          font-family: var(--font-hind-siliguri), 'Hind Siliguri', sans-serif;
          color: var(--guest-text);
          max-width: 1280px;
          margin: 0 auto;
          background: var(--glass);
          backdrop-filter: blur(16px);
          -webkit-backdrop-filter: blur(16px);
          border: 1px solid rgba(255, 255, 255, 0.08);
          border-radius: 16px;
          padding: 28px 28px 20px;
        }
        .guest-table-sheet {
          padding: 10px;
        }

        /* ── Village name (print only) ───────────────────────────────────────── */
        .village-print-label {
          margin: 0 0 18px;
          font-size: 16px;
          color: var(--guest-text);
        }
        .village-print-label strong {
          color: var(--guest-accent);
        }


        /* ── Table ────────────────────────────────────────────────────────── */
        .table-scroll {
          overflow-x: auto;
          border-radius: 12px;
        }
        .guest-table {
          width: 100%;
          min-width: 680px;
          border-collapse: collapse;
          table-layout: fixed;
          font-size: 14.5px;
        }
        col.col-serial { width: 8%; }
        col.col-name { width: 34%; }
        col.col-count { width: 10%; }
        col.col-card { width: 12%; }
        col.col-attend { width: 12%; }
        col.col-attend-count { width: 16%; }
        col.col-actions { width: 76px; }

        .guest-table thead th {
          background: transparent;
          color: var(--guest-text-secondary);
          font-weight: 500;
          font-size: 11.5px;
          text-transform: uppercase;
          letter-spacing: 0.08em;
          text-align: left;
          padding: 10px 10px;
          white-space: nowrap;
          border-bottom: 1px solid rgba(255, 255, 255, 0.08);
        }
        .th-with-check {
          display: flex;
          flex-direction: column;
          align-items: center;
          gap: 4px;
        }
        .guest-table th.col-serial,
        .guest-table td.col-serial,
        .guest-table th.col-count,
        .guest-table td.col-count,
        .guest-table th.col-card,
        .guest-table td.col-card,
        .guest-table th.col-attend,
        .guest-table td.col-attend,
        .guest-table th.col-attend-count,
        .guest-table td.col-attend-count {
          text-align: center;
        }
        .guest-table tbody tr {
          border-top: 1px solid rgba(255, 255, 255, 0.05);
          transition: background 0.15s ease;
        }
        .guest-table tbody tr:first-child {
          border-top: none;
        }
        .guest-table tbody tr:nth-child(even) {
          background: rgba(255, 255, 255, 0.015);
        }
        .guest-table tbody tr:hover {
          background: rgba(255, 255, 255, 0.025);
        }
        .guest-table tbody tr.row-cancelled td:not(.col-actions) {
          position: relative;
          opacity: 0.45;
        }
        .guest-table tbody tr.row-cancelled td:not(.col-actions)::after {
          content: '';
          position: absolute;
          left: 0;
          right: 0;
          top: 50%;
          border-top: 1.5px solid rgba(248, 113, 113, 0.8);
          pointer-events: none;
          z-index: 2;
        }
        .guest-table tbody td {
          height: 44px;
          padding: 6px 10px;
          vertical-align: middle;
        }
        .guest-table td.col-serial {
          color: var(--guest-text-secondary);
          font-family: ui-monospace, 'SF Mono', Menlo, monospace;
          font-size: 12px;
        }
        .print-only-row {
          display: none;
        }

        .cell-input {
          width: 100%;
          border: 1px solid rgba(255, 255, 255, 0.1);
          background: rgba(255, 255, 255, 0.05);
          border-radius: 8px;
          font-family: inherit;
          font-size: 14.5px;
          color: var(--guest-text);
          padding: 6px 10px;
          outline: none;
          transition: border-color 0.15s ease, background 0.15s ease;
        }
        .cell-input:focus {
          border-color: rgba(212, 175, 55, 0.4);
          background: rgba(212, 175, 55, 0.08);
        }
        .count-input {
          text-align: center;
        }
        .checkbox-visual input[type='checkbox'] {
          appearance: none;
          -webkit-appearance: none;
          width: 15px;
          height: 15px;
          margin: 0;
          border: 1.3px solid var(--guest-text-secondary);
          border-radius: 2px;
          background: rgba(255, 255, 255, 0.06);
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
          border: solid #1c1917;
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
          position: relative;
          vertical-align: middle;
        }
        .checkbox-visual-static.is-checked {
          border-color: var(--guest-accent);
          background: var(--guest-accent);
        }
        .checkbox-visual-static.is-checked::after {
          content: '';
          position: absolute;
          left: 4px;
          top: 1px;
          width: 4px;
          height: 8px;
          border: solid #1c1917;
          border-width: 0 2px 2px 0;
          transform: rotate(45deg);
        }

        /* ── Print All: screen-hidden, one sheet per village on its own page ── */
        .print-all-sheet {
          display: none;
        }
        @media print {
          .print-all-sheet {
            display: block;
          }
          .print-all-break {
            page-break-after: always;
          }
        }

        .row-actions {
          display: inline-flex;
          align-items: center;
          justify-content: center;
          gap: 4px;
        }
        .row-cut,
        .row-delete {
          display: inline-flex;
          align-items: center;
          justify-content: center;
          width: 26px;
          height: 26px;
          border: none;
          background: transparent;
          color: var(--guest-text-secondary);
          cursor: pointer;
          border-radius: 6px;
          transition: color 0.15s ease, background 0.15s ease;
        }
        .row-cut:hover {
          color: #fbbf24;
          background: rgba(251, 191, 36, 0.12);
        }
        .row-cut.is-cut {
          color: #f87171;
          background: rgba(248, 113, 113, 0.16);
        }
        .row-cut.is-cut:hover {
          color: #fca5a5;
          background: rgba(248, 113, 113, 0.24);
        }
        .row-delete:hover {
          color: #f87171;
          background: rgba(248, 113, 113, 0.08);
        }
        .row-cut:focus-visible,
        .row-delete:focus-visible {
          outline: 2px solid var(--guest-accent);
          outline-offset: 1px;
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
          font-size: 14px;
          font-weight: 600;
          color: var(--guest-accent);
          background: rgba(212, 175, 55, 0.1);
          border: 1.3px solid rgba(212, 175, 55, 0.3);
          border-radius: 5px;
          padding: 7px 14px;
          cursor: pointer;
        }
        .add-row-btn:hover {
          background: rgba(212, 175, 55, 0.2);
          color: var(--guest-accent);
        }
        .table-stats {
          display: flex;
          gap: 18px;
          font-size: 13.5px;
          color: var(--guest-text-secondary);
        }
        .table-stats strong {
          color: var(--guest-text);
        }

        .footer-note {
          margin: 18px 0 0;
          font-size: 12.5px;
          color: var(--guest-text-secondary);
        }

        /* ── Mobile ───────────────────────────────────────────────────────── */
        @media (max-width: 640px) {
          .sheet {
            padding: 18px 14px 16px;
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
            --guest-text: #2a2422;
            --guest-text-secondary: #5a4e4a;
            --guest-border: #ddd3cf;
            --guest-divider: #eee7e4;
            background: #fff;
            padding: 0;
            min-height: 0;
          }
          .sheet {
            max-width: none;
            margin: 0;
            background: #fff;
            backdrop-filter: none;
            -webkit-backdrop-filter: none;
            border: 1.5px solid var(--guest-accent);
            padding: 10px 14px;
          }
          .guest-table {
            min-width: 0;
            font-size: 12.5px;
          }
          .cell-input {
            font-size: 12.5px;
            color: #000;
            border: none;
            background: transparent;
            border-radius: 0;
            padding: 2px 2px;
          }
          .guest-table td.col-serial {
            color: var(--guest-text);
            font-family: inherit;
            font-size: inherit;
          }
          .checkbox-visual input[type='checkbox'] {
            background: #fff;
          }
          .th-with-check .checkbox-visual input[type='checkbox'] {
            border-color: #1c1917;
          }
          .table-scroll {
            border: 1px solid var(--guest-border);
            border-radius: 0;
          }
          .guest-table thead th {
            background: var(--guest-accent);
            color: #1c1917;
            font-weight: 600;
            font-size: 11.5px;
            text-transform: none;
            letter-spacing: normal;
            padding: 7px 6px;
            border-bottom: none;
          }
          .guest-table tbody tr {
            border-top: none;
            background: transparent !important;
          }
          .guest-table tbody tr.row-cancelled td:not(.col-actions) {
            opacity: 0.55;
          }
          .guest-table tbody tr.row-cancelled td:not(.col-actions)::after {
            border-top-color: #2a2422;
          }
          .guest-table tbody td {
            height: 36px;
            padding: 0 6px;
            border-bottom: 1px solid var(--guest-border);
            border-right: 1px solid var(--guest-divider);
          }
          .guest-table tbody td:last-child,
          .guest-table thead th:last-child {
            border-right: none;
          }
        }
      `}</style>
    </div>
  );
}
