import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  BellRing,
  Check,
  CheckCircle2,
  CheckSquare,
  Eye,
  Lock,
  Package,
  Pencil,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  Share2,
  ShoppingCart,
  Square,
  Trash2,
  Users,
  WifiOff,
  X,
} from 'lucide-react';
import type {
  RestockItem,
  RestockShare,
  SharePermission,
  StockStatus,
} from '../types/app';
import { formatMoney, generateId } from '../utils/currency';
import { FormattedNumberInput } from './FormattedNumberInput';
import { ConfirmDialog } from './ConfirmDialog';
import { useBodyScrollLock } from '../utils/scrollLock';

interface RestockViewProps {
  currency: string;
  items: RestockItem[];
  currentUsername: string;
  isOnline: boolean;
  authToken: string | null;
  outgoingShares: RestockShare[];
  approvedIncomingShares: RestockShare[];
  pendingIncomingShares: RestockShare[];
  onSaveItem: (item: Omit<RestockItem, 'updated_at' | 'deleted'>) => Promise<void>;
  onBulkSaveItems: (
    items: Omit<RestockItem, 'updated_at' | 'deleted'>[],
    toastLabel: string
  ) => Promise<void>;
  onDeleteItems: (ids: string[]) => Promise<void>;
  onRefreshShares: () => Promise<void>;
  onCreateShare: (targetUsername: string, permission: SharePermission) => Promise<void>;
  onUpdateSharePermission: (shareId: string, permission: SharePermission) => Promise<void>;
  onRespondShare: (
    shareId: string,
    status: 'approved' | 'declined',
    ownerUsername: string
  ) => Promise<void>;
  onRevokeShare: (shareId: string, label: string) => Promise<void>;
  onSyncMyList: () => Promise<void>;
  onNotify: (text: string) => void;
}

const RESTOCK_CATEGORIES = [
  'Pantry & Staples',
  'Beverages & Water',
  'Bath & Personal Care',
  'Cleaning & Home',
  'Fresh & Dairy',
  'Other',
];

const HOUSEHOLD_PRESETS: {
  name: string;
  category: string;
  quantity_label: string;
}[] = [
  { name: 'Bath Soap', category: 'Bath & Personal Care', quantity_label: '2 bars' },
  { name: 'Rice', category: 'Pantry & Staples', quantity_label: '5 kg bag' },
  { name: 'Bottled Water', category: 'Beverages & Water', quantity_label: '1 case' },
  { name: 'Cooking Oil', category: 'Pantry & Staples', quantity_label: '2 L bottle' },
  { name: 'Dishwashing Liquid', category: 'Cleaning & Home', quantity_label: '1 bottle' },
  { name: 'Laundry Detergent', category: 'Cleaning & Home', quantity_label: '1 pack' },
];

export const RestockView: React.FC<RestockViewProps> = ({
  currency,
  items,
  currentUsername,
  isOnline,
  authToken,
  outgoingShares,
  approvedIncomingShares,
  pendingIncomingShares,
  onSaveItem,
  onBulkSaveItems,
  onDeleteItems,
  onRefreshShares,
  onCreateShare,
  onUpdateSharePermission,
  onRespondShare,
  onRevokeShare,
  onSyncMyList,
  onNotify,
}) => {
  const [viewMode, setViewMode] = useState<'mine' | 'shared'>('mine');
  const [selectedOwner, setSelectedOwner] = useState<string | null>(null);
  const [sharedShareInfo, setSharedShareInfo] = useState<RestockShare | null>(null);
  const [sharedItems, setSharedItems] = useState<RestockItem[]>([]);
  const [sharedLoading, setSharedLoading] = useState(false);
  const [sharedError, setSharedError] = useState<string | null>(null);

  const [filter, setFilter] = useState<'to-buy' | 'all' | 'stocked'>('to-buy');
  const [search, setSearch] = useState('');
  const [showSheet, setShowSheet] = useState(false);
  const [editing, setEditing] = useState<RestockItem | null>(null);
  const [showShareModal, setShowShareModal] = useState(false);
  useBodyScrollLock(showSheet || showShareModal);

  const [shareUsername, setShareUsername] = useState('');
  const [sharePermission, setSharePermission] = useState<SharePermission>('read');
  const [shareSubmitting, setShareSubmitting] = useState(false);
  const [shareError, setShareError] = useState<string | null>(null);

  const [name, setName] = useState('');
  const [category, setCategory] = useState('Pantry & Staples');
  const [quantityLabel, setQuantityLabel] = useState('');
  const [estimatedPrice, setEstimatedPrice] = useState('');
  const [isConsumable, setIsConsumable] = useState(true);
  const [stockStatus, setStockStatus] = useState<StockStatus>('low');
  const [notes, setNotes] = useState('');

  const [bulkMode, setBulkMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [confirmState, setConfirmState] = useState<{
    open: boolean;
    kind: 'delete-items' | 'revoke-share';
    ids: string[];
    shareId?: string;
    shareLabel?: string;
    title: string;
    message: string;
    confirmLabel?: string;
  }>({ open: false, kind: 'delete-items', ids: [], title: '', message: '' });

  const loadSharedList = useCallback(
    async (ownerUsername: string) => {
      if (!authToken || !isOnline) {
        setSharedError('Connect to the internet to load shared restock lists.');
        return;
      }
      setSharedLoading(true);
      setSharedError(null);
      try {
        const res = await fetch(
          `/api/restock/shared/${encodeURIComponent(ownerUsername)}/items`,
          {
            headers: { Authorization: `Bearer ${authToken}` },
          }
        );
        const data = (await res.json()) as {
          share?: RestockShare;
          items?: RestockItem[];
          error?: string;
        };
        if (!res.ok) {
          throw new Error(data.error || 'Could not load shared restock list');
        }
        setSharedShareInfo(data.share ?? null);
        setSharedItems(Array.isArray(data.items) ? data.items : []);
      } catch (err) {
        setSharedError(err instanceof Error ? err.message : 'Failed to load shared list');
      } finally {
        setSharedLoading(false);
      }
    },
    [authToken, isOnline]
  );

  // Keep shared view valid if shares are revoked or refreshed
  useEffect(() => {
    if (viewMode !== 'shared') return;
    if (approvedIncomingShares.length === 0) {
      setViewMode('mine');
      setSelectedOwner(null);
      setSharedShareInfo(null);
      setSharedItems([]);
      return;
    }
    if (selectedOwner) {
      const stillValid = approvedIncomingShares.find(
        (s) => s.owner_username === selectedOwner
      );
      if (!stillValid) {
        setSelectedOwner(null);
        setSharedShareInfo(null);
        setSharedItems([]);
      } else {
        setSharedShareInfo(stillValid);
      }
    }
  }, [viewMode, selectedOwner, approvedIncomingShares]);

  const switchToMine = () => {
    setViewMode('mine');
    setBulkMode(false);
    setSelectedIds(new Set());
    window.scrollTo({ top: 0, left: 0, behavior: 'auto' });
    if (isOnline && authToken) {
      void onSyncMyList();
    }
  };

  const switchToShared = (owner?: string | null) => {
    setViewMode('shared');
    setBulkMode(false);
    setSelectedIds(new Set());
    window.scrollTo({ top: 0, left: 0, behavior: 'auto' });

    if (owner) {
      setSelectedOwner(owner);
      void loadSharedList(owner);
    } else if (approvedIncomingShares.length === 1) {
      const soleOwner = approvedIncomingShares[0].owner_username;
      setSelectedOwner(soleOwner);
      void loadSharedList(soleOwner);
    } else {
      setSelectedOwner(null);
      setSharedShareInfo(null);
      setSharedItems([]);
    }
  };

  const isMine = viewMode === 'mine';
  const activeShareMeta = useMemo(() => {
    if (isMine || !selectedOwner) return null;
    return (
      sharedShareInfo ??
      approvedIncomingShares.find((s) => s.owner_username === selectedOwner) ??
      null
    );
  }, [isMine, selectedOwner, sharedShareInfo, approvedIncomingShares]);

  const activePermission: 'owner' | SharePermission = isMine
    ? 'owner'
    : activeShareMeta?.permission ?? 'read';
  const canMutateItems = isMine || (Boolean(selectedOwner) && activePermission === 'edit');
  const canDeleteItems = isMine; // Target shared users can NEVER remove items
  const activeListOwner = isMine ? currentUsername : selectedOwner ?? '';
  const activeItems = isMine ? items : selectedOwner ? sharedItems : [];

  const counts = useMemo(() => {
    const toBuyItems = activeItems.filter(
      (i) => i.stock_status === 'out' || i.stock_status === 'low'
    );
    const outCount = activeItems.filter((i) => i.stock_status === 'out').length;
    const lowCount = activeItems.filter((i) => i.stock_status === 'low').length;
    const stockedCount = activeItems.filter((i) => i.stock_status === 'stocked').length;
    const inCartItems = toBuyItems.filter((i) => i.in_cart === 1);
    const estToBuyCost = toBuyItems.reduce((s, i) => s + (i.estimated_price || 0), 0);
    return {
      toBuyCount: toBuyItems.length,
      outCount,
      lowCount,
      stockedCount,
      inCartCount: inCartItems.length,
      estToBuyCost,
      inCartItems,
    };
  }, [activeItems]);

  const filteredItems = useMemo(() => {
    const q = search.trim().toLowerCase();
    const statusOrder: Record<StockStatus, number> = { out: 0, low: 1, stocked: 2 };
    return activeItems
      .filter((item) => {
        if (filter === 'to-buy' && item.stock_status === 'stocked') return false;
        if (filter === 'stocked' && item.stock_status !== 'stocked') return false;
        if (!q) return true;
        return (
          item.name.toLowerCase().includes(q) ||
          item.category.toLowerCase().includes(q)
        );
      })
      .sort((a, b) => {
        if (filter === 'to-buy' && a.in_cart !== b.in_cart) {
          return a.in_cart - b.in_cart;
        }
        const diff = statusOrder[a.stock_status] - statusOrder[b.stock_status];
        if (diff !== 0) return diff;
        return a.name.localeCompare(b.name);
      });
  }, [activeItems, filter, search]);

  const saveSharedSingleItem = async (
    item: Omit<RestockItem, 'updated_at' | 'deleted'>,
    isNew: boolean
  ) => {
    if (!authToken || !selectedOwner) return;
    if (!isOnline) {
      onNotify('Connect to the internet to update shared items');
      return;
    }
    const url = isNew
      ? `/api/restock/shared/${encodeURIComponent(selectedOwner)}/items`
      : `/api/restock/shared/${encodeURIComponent(selectedOwner)}/items/${encodeURIComponent(
          item.id
        )}`;
    const res = await fetch(url, {
      method: isNew ? 'POST' : 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${authToken}`,
      },
      body: JSON.stringify(item),
    });
    const data = (await res.json()) as { item?: RestockItem; error?: string };
    if (!res.ok || !data.item) {
      onNotify(data.error || 'Could not save shared item');
      return;
    }
    const saved = data.item;
    setSharedItems((prev) =>
      isNew ? [...prev, saved] : prev.map((it) => (it.id === saved.id ? saved : it))
    );
    if (isNew) {
      onNotify(`Added "${saved.name}" to @${selectedOwner}'s list`);
    }
  };

  const bulkUpdateSharedItems = async (
    updates: { id: string; stock_status: StockStatus; in_cart: number }[],
    toastLabel: string
  ) => {
    if (!authToken || !selectedOwner) return;
    if (!isOnline) {
      onNotify('Connect to the internet to update shared items');
      return;
    }
    const res = await fetch(
      `/api/restock/shared/${encodeURIComponent(selectedOwner)}/items/bulk`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify({ updates }),
      }
    );
    const data = (await res.json()) as { items?: RestockItem[]; error?: string };
    if (!res.ok) {
      onNotify(data.error || 'Could not update shared items');
      return;
    }
    if (Array.isArray(data.items)) {
      setSharedItems(data.items);
    }
    onNotify(toastLabel);
  };

  const handleItemMutation = async (
    item: Omit<RestockItem, 'updated_at' | 'deleted'>,
    isNew = false
  ) => {
    if (!canMutateItems) return;
    if (isMine) {
      await onSaveItem(item);
    } else {
      await saveSharedSingleItem(item, isNew);
    }
  };

  const openNew = () => {
    if (!canMutateItems) return;
    setEditing(null);
    setName('');
    setCategory('Pantry & Staples');
    setQuantityLabel('');
    setEstimatedPrice('');
    setIsConsumable(true);
    setStockStatus('low');
    setNotes('');
    setShowSheet(true);
  };

  const openEdit = (item: RestockItem) => {
    if (!canMutateItems) return;
    setEditing(item);
    setName(item.name);
    setCategory(item.category);
    setQuantityLabel(item.quantity_label);
    setEstimatedPrice(item.estimated_price > 0 ? String(item.estimated_price) : '');
    setIsConsumable(item.is_consumable === 1);
    setStockStatus(item.stock_status);
    setNotes(item.notes);
    setShowSheet(true);
  };

  const handleSaveForm = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim() || !canMutateItems) return;
    const price = Number(estimatedPrice) || 0;
    const isNew = !editing;

    await handleItemMutation(
      {
        id: editing?.id ?? generateId('restock'),
        name: name.trim(),
        category: category || 'Pantry & Staples',
        quantity_label: quantityLabel.trim(),
        estimated_price: Number.isFinite(price) && price > 0 ? price : 0,
        is_consumable: isConsumable ? 1 : 0,
        stock_status: stockStatus,
        in_cart: stockStatus === 'stocked' ? 0 : editing?.in_cart ?? 0,
        notes: notes.trim(),
        created_by: editing?.created_by ?? currentUsername,
      },
      isNew
    );
    setShowSheet(false);
  };

  const handleSeedPresets = async (presets: typeof HOUSEHOLD_PRESETS) => {
    if (!isMine) return;
    const existingNames = new Set(items.map((i) => i.name.trim().toLowerCase()));
    const batch = presets
      .filter((p) => !existingNames.has(p.name.toLowerCase()))
      .map((p) => ({
        id: generateId('restock'),
        name: p.name,
        category: p.category,
        quantity_label: p.quantity_label,
        estimated_price: 0,
        is_consumable: 1,
        stock_status: 'low' as StockStatus,
        in_cart: 0,
        notes: '',
        created_by: currentUsername,
      }));

    if (batch.length === 0) return;
    await onBulkSaveItems(
      batch,
      batch.length === 1 ? `Added "${batch[0].name}"` : `Added ${batch.length} household staples`
    );
  };

  const handleCompleteShop = async () => {
    if (!canMutateItems || counts.inCartItems.length === 0) return;
    const label = `Restocked ${counts.inCartItems.length} ${
      counts.inCartItems.length === 1 ? 'item' : 'items'
    }`;
    if (isMine) {
      const updates = counts.inCartItems.map((item) => ({
        ...item,
        stock_status: 'stocked' as StockStatus,
        in_cart: 0,
      }));
      await onBulkSaveItems(updates, label);
    } else {
      await bulkUpdateSharedItems(
        counts.inCartItems.map((item) => ({
          id: item.id,
          stock_status: 'stocked' as StockStatus,
          in_cart: 0,
        })),
        label
      );
    }
  };

  const handleResetConsumablesToBuy = async () => {
    if (!canMutateItems) return;
    const reusable = activeItems.filter(
      (i) => i.is_consumable === 1 && i.stock_status === 'stocked'
    );
    if (reusable.length === 0) return;
    const label = `Reset ${reusable.length} reusable ${
      reusable.length === 1 ? 'staple' : 'staples'
    } to buy`;

    if (isMine) {
      const updates = reusable.map((item) => ({
        ...item,
        stock_status: 'low' as StockStatus,
        in_cart: 0,
      }));
      await onBulkSaveItems(updates, label);
    } else {
      await bulkUpdateSharedItems(
        reusable.map((item) => ({
          id: item.id,
          stock_status: 'low' as StockStatus,
          in_cart: 0,
        })),
        label
      );
    }
    setFilter('to-buy');
  };

  const toggleSelected = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleBulkStatus = async (status: StockStatus) => {
    if (!canMutateItems) return;
    const selected = activeItems.filter((i) => selectedIds.has(i.id));
    if (selected.length === 0) return;
    const label = `${selected.length} ${
      selected.length === 1 ? 'item' : 'items'
    } marked ${status}`;

    if (isMine) {
      await onBulkSaveItems(
        selected.map((i) => ({
          ...i,
          stock_status: status,
          in_cart: status === 'stocked' ? 0 : i.in_cart,
        })),
        label
      );
    } else {
      await bulkUpdateSharedItems(
        selected.map((i) => ({
          id: i.id,
          stock_status: status,
          in_cart: status === 'stocked' ? 0 : i.in_cart,
        })),
        label
      );
    }
    setSelectedIds(new Set());
    setBulkMode(false);
  };

  const handleSendShareInvite = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!shareUsername.trim()) return;
    setShareSubmitting(true);
    setShareError(null);
    try {
      await onCreateShare(shareUsername, sharePermission);
      setShareUsername('');
      setSharePermission('read');
    } catch (err) {
      setShareError(err instanceof Error ? err.message : 'Failed to send share invite');
    } finally {
      setShareSubmitting(false);
    }
  };

  const showUserPicker = viewMode === 'shared' && approvedIncomingShares.length > 0;
  const showItemWorkspace = isMine || Boolean(selectedOwner);

  return (
    <div className="space-y-4 sm:space-y-5">
      {/* Pending Incoming Share Invites Notification */}
      {pendingIncomingShares.length > 0 && (
        <div className="space-y-2.5">
          {pendingIncomingShares.map((share) => (
            <div
              key={share.id}
              className="rounded-2xl bg-violet-50 dark:bg-violet-950/40 border border-violet-200 dark:border-violet-800 p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
            >
              <div className="flex items-start gap-2.5 min-w-0">
                <BellRing className="w-4 h-4 text-violet-700 dark:text-violet-400 shrink-0 mt-0.5" />
                <div className="min-w-0">
                  <div className="text-xs sm:text-sm font-semibold text-slate-900 dark:text-slate-100">
                    Share Request from @{share.owner_username}
                  </div>
                  <div className="text-xs text-slate-600 dark:text-slate-300 mt-0.5">
                    {share.owner_display_name} wants to share their household restock list (
                    {share.permission === 'edit' ? 'Editable — add & edit items' : 'Read-only'})
                  </div>
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0 self-end sm:self-center">
                <button
                  type="button"
                  onClick={() =>
                    onRespondShare(share.id, 'approved', share.owner_username)
                  }
                  disabled={!isOnline || !authToken}
                  className="min-h-[36px] px-3.5 rounded-xl bg-violet-700 hover:bg-violet-800 text-white text-xs font-medium disabled:opacity-50"
                >
                  Approve
                </button>
                <button
                  type="button"
                  onClick={() =>
                    onRespondShare(share.id, 'declined', share.owner_username)
                  }
                  disabled={!isOnline || !authToken}
                  className="min-h-[36px] px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-medium text-slate-700 dark:text-slate-200 disabled:opacity-50"
                >
                  Decline
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div className="min-w-0">
          <h1 className="font-display text-xl sm:text-2xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
            {isMine
              ? 'Smart Grocery & Restock'
              : selectedOwner
              ? `@${selectedOwner}'s Restock List`
              : 'Shared Restock Lists'}
          </h1>
          <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400 mt-0.5">
            {isMine
              ? 'Reusable household staples with stock indicators and family sharing'
              : selectedOwner && activeShareMeta
              ? `${activeShareMeta.owner_display_name} · ${
                  activePermission === 'edit'
                    ? 'Editable (add & update items, owner deletes)'
                    : 'Read-only access'
                }`
              : 'Select a user below to view their shared household restock list'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {isMine ? (
            <>
              {approvedIncomingShares.length > 0 && (
                <button
                  type="button"
                  onClick={() => switchToShared(null)}
                  className="min-h-[42px] px-3 py-2 rounded-xl border border-violet-200 dark:border-violet-800 bg-violet-50/70 dark:bg-violet-950/30 hover:bg-violet-100 dark:hover:bg-violet-950/50 text-xs sm:text-sm font-medium text-violet-800 dark:text-violet-300 flex items-center gap-1.5 whitespace-nowrap"
                >
                  <Users className="w-4 h-4 shrink-0" />
                  <span>Shared ({approvedIncomingShares.length})</span>
                </button>
              )}

              <button
                type="button"
                onClick={() => {
                  setShareError(null);
                  setShowShareModal(true);
                  if (isOnline && authToken) void onRefreshShares();
                }}
                className="min-h-[42px] px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#131C22] hover:bg-slate-50 dark:hover:bg-slate-800 text-xs sm:text-sm font-medium text-slate-700 dark:text-slate-200 flex items-center gap-1.5 whitespace-nowrap"
              >
                <Share2 className="w-3.5 h-3.5 text-violet-700 dark:text-violet-400 shrink-0" />
                <span>
                  Share{outgoingShares.length > 0 ? ` (${outgoingShares.length})` : ''}
                </span>
              </button>
            </>
          ) : (
            <button
              type="button"
              onClick={switchToMine}
              className="min-h-[42px] px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#131C22] hover:bg-slate-50 dark:hover:bg-slate-800 text-xs sm:text-sm font-medium text-slate-700 dark:text-slate-200 flex items-center gap-1.5 whitespace-nowrap"
            >
              <ArrowLeft className="w-4 h-4 text-violet-700 dark:text-violet-400 shrink-0" />
              <span>My List</span>
            </button>
          )}

          {showItemWorkspace && canMutateItems && counts.stockedCount > 0 && (
            <button
              type="button"
              onClick={handleResetConsumablesToBuy}
              className="min-h-[42px] px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#131C22] hover:bg-slate-50 dark:hover:bg-slate-800 text-xs sm:text-sm font-medium text-slate-700 dark:text-slate-200 flex items-center gap-1.5 whitespace-nowrap"
            >
              <RotateCcw className="w-3.5 h-3.5 text-violet-700 dark:text-violet-400" />
              <span>Reuse List</span>
            </button>
          )}

          {showItemWorkspace && canMutateItems && (
            <button
              type="button"
              onClick={openNew}
              className="min-h-[42px] px-4 py-2 rounded-xl bg-violet-700 hover:bg-violet-800 text-white text-xs sm:text-sm font-medium flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap"
            >
              <Plus className="w-4 h-4 shrink-0" />
              <span>Add Item</span>
            </button>
          )}
        </div>
      </div>

      {/* Shared User Selector (shows list of users who shared with me) */}
      {showUserPicker && (
        <div className="bg-white dark:bg-[#131C22] border border-slate-200 dark:border-slate-800 rounded-2xl p-3.5 sm:p-4 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <div className="text-xs font-semibold text-slate-700 dark:text-slate-200">
              {approvedIncomingShares.length > 1
                ? 'Select Shared User List'
                : 'Shared List Access'}
            </div>
            {selectedOwner && (
              <button
                type="button"
                onClick={() => void loadSharedList(selectedOwner)}
                disabled={sharedLoading || !isOnline}
                className="min-h-[32px] px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 text-[11px] font-medium text-slate-600 dark:text-slate-300 flex items-center gap-1 disabled:opacity-50"
              >
                <RefreshCw className={`w-3 h-3 ${sharedLoading ? 'animate-spin' : ''}`} />
                <span>Refresh</span>
              </button>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
            {approvedIncomingShares.map((s) => {
              const active = selectedOwner === s.owner_username;
              return (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => switchToShared(s.owner_username)}
                  className={`text-left rounded-xl border p-3 transition-colors flex items-center justify-between gap-2 ${
                    active
                      ? 'border-violet-600 bg-violet-50/70 dark:bg-violet-950/40'
                      : 'border-slate-200 dark:border-slate-800 hover:border-violet-300 dark:hover:border-violet-700'
                  }`}
                >
                  <div className="min-w-0">
                    <div className="text-xs sm:text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                      {s.owner_display_name}
                    </div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate mt-0.5">
                      @{s.owner_username} ·{' '}
                      <span
                        className={
                          s.permission === 'edit'
                            ? 'text-violet-700 dark:text-violet-400 font-medium'
                            : 'text-slate-500 dark:text-slate-400'
                        }
                      >
                        {s.permission === 'edit' ? 'Editable' : 'Read-only'}
                      </span>
                    </div>
                  </div>
                  {s.permission === 'edit' ? (
                    <Pencil className="w-3.5 h-3.5 text-violet-700 dark:text-violet-400 shrink-0" />
                  ) : (
                    <Eye className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                  )}
                </button>
              );
            })}
          </div>

          {!isOnline && (
            <div className="flex items-center gap-2 text-xs text-amber-700 dark:text-amber-400 pt-1">
              <WifiOff className="w-3.5 h-3.5 shrink-0" />
              <span>Internet connection required to fetch or edit shared lists.</span>
            </div>
          )}
        </div>
      )}

      {/* Shared List Permission Banner */}
      {!isMine && selectedOwner && activeShareMeta && (
        <div className="rounded-2xl bg-slate-100/80 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 px-3.5 py-2.5 flex items-center gap-2.5 text-xs text-slate-600 dark:text-slate-300">
          {activePermission === 'edit' ? (
            <>
              <Pencil className="w-4 h-4 text-violet-700 dark:text-violet-400 shrink-0" />
              <span>
                You have <strong className="text-slate-900 dark:text-slate-100">Editable</strong>{' '}
                access — you can add new items or update existing items. Only{' '}
                <strong className="text-slate-900 dark:text-slate-100">@{selectedOwner}</strong>{' '}
                can remove items.
              </span>
            </>
          ) : (
            <>
              <Lock className="w-4 h-4 text-slate-500 shrink-0" />
              <span>
                You have <strong className="text-slate-900 dark:text-slate-100">Read-only</strong>{' '}
                access to @{selectedOwner}&apos;s restock list.
              </span>
            </>
          )}
        </div>
      )}

      {/* Shared Fetch Error / Loading */}
      {!isMine && selectedOwner && sharedError && (
        <div className="rounded-2xl bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-800 p-3.5 text-xs text-rose-700 dark:text-rose-300 flex items-center justify-between gap-2">
          <span>{sharedError}</span>
          <button
            type="button"
            onClick={() => void loadSharedList(selectedOwner)}
            className="min-h-[32px] px-3 rounded-lg bg-rose-600 text-white text-xs font-medium shrink-0"
          >
            Retry
          </button>
        </div>
      )}

      {!isMine && !selectedOwner && approvedIncomingShares.length > 1 && (
        <div className="bg-white dark:bg-[#131C22] border border-slate-200 dark:border-slate-800 rounded-2xl p-8 text-center text-xs sm:text-sm text-slate-500 dark:text-slate-400">
          Choose one of the shared users above to open their household restock list.
        </div>
      )}

      {showItemWorkspace && (
        <>
          {/* KPI Strip */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
            <div className="bg-white dark:bg-[#131C22] border border-slate-200 dark:border-slate-800 rounded-2xl p-3 sm:p-4">
              <div className="text-[11px] sm:text-xs font-medium text-slate-500 dark:text-slate-400">
                To Buy
              </div>
              <div className="font-mono text-base sm:text-xl font-semibold tabular-nums text-slate-900 dark:text-slate-100 mt-1">
                {counts.toBuyCount} {counts.toBuyCount === 1 ? 'item' : 'items'}
              </div>
              {counts.estToBuyCost > 0 && (
                <div className="text-[10px] sm:text-[11px] font-mono tabular-nums text-slate-400 mt-0.5 truncate">
                  Est. {formatMoney(counts.estToBuyCost, currency)}
                </div>
              )}
            </div>

            <div className="bg-white dark:bg-[#131C22] border border-slate-200 dark:border-slate-800 rounded-2xl p-3 sm:p-4">
              <div className="text-[11px] sm:text-xs font-medium text-slate-500 dark:text-slate-400">
                Out of Stock
              </div>
              <div className="font-mono text-base sm:text-xl font-semibold tabular-nums text-rose-600 dark:text-rose-400 mt-1">
                {counts.outCount}
              </div>
            </div>

            <div className="bg-white dark:bg-[#131C22] border border-slate-200 dark:border-slate-800 rounded-2xl p-3 sm:p-4">
              <div className="text-[11px] sm:text-xs font-medium text-slate-500 dark:text-slate-400">
                Running Low
              </div>
              <div className="font-mono text-base sm:text-xl font-semibold tabular-nums text-amber-700 dark:text-amber-400 mt-1">
                {counts.lowCount}
              </div>
            </div>

            <div className="bg-white dark:bg-[#131C22] border border-slate-200 dark:border-slate-800 rounded-2xl p-3 sm:p-4">
              <div className="text-[11px] sm:text-xs font-medium text-slate-500 dark:text-slate-400">
                Stocked Staples
              </div>
              <div className="font-mono text-base sm:text-xl font-semibold tabular-nums text-violet-700 dark:text-violet-400 mt-1">
                {counts.stockedCount}
              </div>
            </div>
          </div>

          {/* Cart Checkout Banner */}
          {canMutateItems && counts.inCartCount > 0 && (
            <div className="rounded-2xl bg-violet-50 dark:bg-violet-950/40 border border-violet-200 dark:border-violet-800 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2.5">
              <div className="flex items-center gap-2 text-xs sm:text-sm font-medium text-slate-900 dark:text-slate-100">
                <ShoppingCart className="w-4 h-4 text-violet-700 dark:text-violet-400 shrink-0" />
                <span>
                  {counts.inCartCount} {counts.inCartCount === 1 ? 'item' : 'items'} in cart ready
                  to restock
                </span>
              </div>
              <button
                type="button"
                onClick={handleCompleteShop}
                className="min-h-[38px] px-3.5 rounded-xl bg-violet-700 hover:bg-violet-800 text-white text-xs font-medium"
              >
                Restock Checked ({counts.inCartCount})
              </button>
            </div>
          )}

          {/* Search + Filter + Bulk Controls */}
          <div className="space-y-2.5">
            <div className="flex flex-col sm:flex-row sm:items-center gap-2.5">
              <div className="relative flex-1">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search soap, rice, water, category…"
                  className="w-full min-h-[40px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#131C22] pl-9 pr-3 text-xs sm:text-sm text-slate-900 dark:text-slate-100"
                />
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="inline-flex items-center p-1 bg-slate-100 dark:bg-slate-800/80 rounded-xl">
                  {(
                    [
                      ['to-buy', `To Buy (${counts.toBuyCount})`],
                      ['all', 'All Staples'],
                      ['stocked', 'Stocked'],
                    ] as const
                  ).map(([key, label]) => (
                    <button
                      key={key}
                      type="button"
                      onClick={() => setFilter(key)}
                      className={`min-h-[34px] px-2.5 py-1 text-xs font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 ${
                        filter === key
                          ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                          : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>

                {canMutateItems && filteredItems.length > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      setBulkMode((v) => !v);
                      setSelectedIds(new Set());
                    }}
                    className="min-h-[38px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#131C22] text-xs font-medium text-slate-700 dark:text-slate-200"
                  >
                    {bulkMode ? 'Cancel' : 'Select'}
                  </button>
                )}
              </div>
            </div>

            {canMutateItems && bulkMode && filteredItems.length > 0 && (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl bg-white dark:bg-[#131C22] border border-slate-200 dark:border-slate-800 px-3 py-2">
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      if (selectedIds.size === filteredItems.length) {
                        setSelectedIds(new Set());
                      } else {
                        setSelectedIds(new Set(filteredItems.map((i) => i.id)));
                      }
                    }}
                    className="min-h-[34px] px-2.5 rounded-lg bg-slate-100 dark:bg-slate-800 text-xs font-medium text-slate-700 dark:text-slate-200"
                  >
                    {selectedIds.size === filteredItems.length
                      ? 'None'
                      : `All (${filteredItems.length})`}
                  </button>
                  <span className="text-xs text-slate-500">{selectedIds.size} selected</span>
                </div>

                {selectedIds.size > 0 && (
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => handleBulkStatus('low')}
                      className="min-h-[34px] px-2.5 rounded-lg border border-amber-300 dark:border-amber-800 text-xs font-medium text-amber-700 dark:text-amber-300"
                    >
                      Need Restock
                    </button>
                    <button
                      type="button"
                      onClick={() => handleBulkStatus('stocked')}
                      className="min-h-[34px] px-2.5 rounded-lg bg-violet-700 text-white text-xs font-medium"
                    >
                      Stocked
                    </button>
                    {canDeleteItems && (
                      <button
                        type="button"
                        onClick={() =>
                          setConfirmState({
                            open: true,
                            kind: 'delete-items',
                            ids: Array.from(selectedIds),
                            title: 'Delete Restock Items',
                            message: `Delete ${selectedIds.size} selected household ${
                              selectedIds.size === 1 ? 'item' : 'items'
                            }?`,
                          })
                        }
                        className="min-h-[34px] px-2.5 rounded-lg bg-rose-600 text-white text-xs font-medium"
                      >
                        Delete ({selectedIds.size})
                      </button>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Empty State or List */}
          {!isMine && sharedLoading && activeItems.length === 0 ? (
            <div className="bg-white dark:bg-[#131C22] border border-slate-200 dark:border-slate-800 rounded-2xl p-8 text-center text-xs sm:text-sm text-slate-500">
              Loading @{selectedOwner}&apos;s restock list…
            </div>
          ) : filteredItems.length === 0 ? (
            <div className="bg-white dark:bg-[#131C22] border border-slate-200 dark:border-slate-800 rounded-2xl sm:rounded-3xl p-6 sm:p-10 text-center space-y-4">
              <Package className="w-8 h-8 text-slate-300 dark:text-slate-700 mx-auto" />
              <div>
                <h3 className="text-sm sm:text-base font-semibold text-slate-900 dark:text-slate-100">
                  {activeItems.length === 0
                    ? isMine
                      ? 'Start your reusable household restock list'
                      : `@${selectedOwner}'s restock list is empty`
                    : filter === 'to-buy'
                    ? 'Everything is stocked'
                    : 'No matching items'}
                </h3>
                <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400 mt-1 max-w-md mx-auto">
                  {activeItems.length === 0
                    ? isMine
                      ? 'Add everyday consumables like soap, rice, and bottled water once, then toggle stock indicators anytime.'
                      : canMutateItems
                      ? 'Add a new household item to get started.'
                      : 'No items have been added yet.'
                    : filter === 'to-buy'
                    ? 'Switch to All Staples or click Reuse List to mark stocked consumables for the next shopping trip.'
                    : 'Try adjusting your search or filter.'}
                </p>
              </div>

              {isMine && activeItems.length === 0 && (
                <div className="space-y-2.5">
                  <button
                    type="button"
                    onClick={() => handleSeedPresets(HOUSEHOLD_PRESETS)}
                    className="min-h-[42px] px-4 py-2 rounded-xl bg-violet-700 hover:bg-violet-800 text-white text-xs sm:text-sm font-medium inline-flex items-center gap-1.5"
                  >
                    <Plus className="w-4 h-4" />
                    Add Common Staples (Soap, Rice, Water…)
                  </button>
                </div>
              )}
            </div>
          ) : (
            <div className="bg-white dark:bg-[#131C22] border border-slate-200 dark:border-slate-800 rounded-2xl sm:rounded-3xl divide-y divide-slate-100 dark:divide-slate-800 overflow-hidden">
              {filteredItems.map((item) => {
                const isSelected = selectedIds.has(item.id);
                const needToBuy = item.stock_status !== 'stocked';
                const addedByOther =
                  Boolean(item.created_by) && item.created_by !== activeListOwner;

                return (
                  <div
                    key={item.id}
                    className="p-3.5 sm:p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 sm:gap-4"
                  >
                    <div className="flex items-start gap-3 min-w-0">
                      {canMutateItems && bulkMode ? (
                        <button
                          type="button"
                          onClick={() => toggleSelected(item.id)}
                          aria-label={`Select ${item.name}`}
                          className="min-h-[36px] min-w-[36px] flex items-center justify-center shrink-0 text-violet-700 dark:text-violet-400"
                        >
                          {isSelected ? (
                            <CheckSquare className="w-5 h-5" />
                          ) : (
                            <Square className="w-5 h-5 text-slate-400" />
                          )}
                        </button>
                      ) : needToBuy ? (
                        canMutateItems ? (
                          <button
                            type="button"
                            onClick={() =>
                              void handleItemMutation({
                                ...item,
                                in_cart: item.in_cart === 1 ? 0 : 1,
                              })
                            }
                            aria-label={
                              item.in_cart === 1
                                ? `Remove ${item.name} from cart`
                                : `Check ${item.name} into cart`
                            }
                            className={`min-h-[36px] min-w-[36px] rounded-full flex items-center justify-center shrink-0 transition-colors ${
                              item.in_cart === 1
                                ? 'bg-violet-700 text-white'
                                : 'border border-slate-300 dark:border-slate-700 text-slate-400 hover:border-violet-600'
                            }`}
                          >
                            <Check className="w-4 h-4" />
                          </button>
                        ) : (
                          <div
                            aria-hidden="true"
                            className={`min-h-[36px] min-w-[36px] rounded-full flex items-center justify-center shrink-0 ${
                              item.in_cart === 1
                                ? 'bg-violet-700/80 text-white'
                                : 'border border-slate-200 dark:border-slate-800 text-slate-300 dark:text-slate-600'
                            }`}
                          >
                            <Check className="w-4 h-4" />
                          </div>
                        )
                      ) : (
                        <div
                          aria-hidden="true"
                          className="min-h-[36px] min-w-[36px] rounded-full bg-emerald-50 dark:bg-emerald-950/40 text-emerald-600 dark:text-emerald-400 flex items-center justify-center shrink-0"
                        >
                          <CheckCircle2 className="w-4 h-4" />
                        </div>
                      )}

                      <div className="min-w-0">
                        <div
                          className={`text-sm sm:text-base font-semibold truncate ${
                            item.in_cart === 1 && needToBuy
                              ? 'line-through text-slate-400 dark:text-slate-500'
                              : 'text-slate-900 dark:text-slate-100'
                          }`}
                        >
                          {item.name}
                        </div>

                        <div className="flex flex-wrap items-center gap-1.5 text-[11px] sm:text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                          <span>{item.category}</span>
                          {item.quantity_label && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span>{item.quantity_label}</span>
                            </>
                          )}
                          {item.estimated_price > 0 && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span className="font-mono tabular-nums">
                                {formatMoney(item.estimated_price, currency)}
                              </span>
                            </>
                          )}
                          <span aria-hidden="true">·</span>
                          <span>{item.is_consumable === 1 ? 'Reusable staple' : 'One-time'}</span>
                          <span aria-hidden="true">·</span>
                          {item.stock_status === 'out' ? (
                            <span className="inline-flex items-center gap-1 font-medium text-rose-600 dark:text-rose-400">
                              <AlertCircle className="w-3 h-3" />
                              Out
                            </span>
                          ) : item.stock_status === 'low' ? (
                            <span className="font-medium text-amber-700 dark:text-amber-400">
                              Low
                            </span>
                          ) : (
                            <span className="font-medium text-emerald-600 dark:text-emerald-400">
                              Stocked
                            </span>
                          )}
                          {addedByOther && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span className="font-medium text-violet-700 dark:text-violet-400">
                                Added by @{item.created_by}
                              </span>
                            </>
                          )}
                        </div>
                      </div>
                    </div>

                    {/* Stock Status Quick Selector + Actions */}
                    {canMutateItems && (
                      <div className="flex items-center justify-between sm:justify-end gap-2 shrink-0 pl-12 sm:pl-0">
                        <div className="inline-flex items-center p-0.5 bg-slate-100 dark:bg-slate-800 rounded-xl">
                          {(['out', 'low', 'stocked'] as StockStatus[]).map((st) => (
                            <button
                              key={st}
                              type="button"
                              onClick={() =>
                                void handleItemMutation({
                                  ...item,
                                  stock_status: st,
                                  in_cart: st === 'stocked' ? 0 : item.in_cart,
                                })
                              }
                              className={`min-h-[32px] px-2.5 rounded-lg text-[11px] font-medium capitalize transition-colors ${
                                item.stock_status === st
                                  ? st === 'out'
                                    ? 'bg-rose-600 text-white'
                                    : st === 'low'
                                    ? 'bg-amber-600 text-white'
                                    : 'bg-violet-700 text-white'
                                  : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                              }`}
                            >
                              {st}
                            </button>
                          ))}
                        </div>

                        {!bulkMode && (
                          <div className="flex items-center gap-0.5">
                            <button
                              type="button"
                              onClick={() => openEdit(item)}
                              className="min-h-[34px] px-2 py-1 rounded-lg text-xs font-medium text-slate-500 hover:text-slate-900 dark:hover:text-slate-100"
                            >
                              Edit
                            </button>
                            {canDeleteItems && (
                              <button
                                type="button"
                                onClick={() =>
                                  setConfirmState({
                                    open: true,
                                    kind: 'delete-items',
                                    ids: [item.id],
                                    title: 'Delete Restock Item',
                                    message: `Remove "${item.name}" from your household list?`,
                                  })
                                }
                                aria-label={`Delete ${item.name}`}
                                className="min-h-[34px] min-w-[34px] rounded-lg flex items-center justify-center text-slate-400 hover:text-rose-600"
                              >
                                <Trash2 className="w-4 h-4" />
                              </button>
                            )}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </>
      )}

      {/* Share Restock List Modal (Full-screen on Mobile) */}
      {showShareModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-xs p-0 sm:p-4 overscroll-contain"
          role="dialog"
          aria-modal="true"
          aria-label="Share Restock List"
        >
          <div className="w-full h-full sm:h-auto sm:max-w-lg bg-white dark:bg-[#131C22] rounded-none sm:rounded-3xl sm:border border-slate-200 dark:border-slate-800 p-4 sm:p-6 sm:max-h-[90vh] overflow-y-auto overscroll-contain">
            <div className="flex items-center justify-between pb-3 mb-4 border-b border-slate-100 dark:border-slate-800 sm:border-0 sm:pb-0">
              <div>
                <h2 className="text-base sm:text-lg font-semibold text-slate-900 dark:text-slate-100">
                  Share Restock List
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Invite another DailyGrid user to view or co-edit your full restock list
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowShareModal(false)}
                aria-label="Close"
                className="min-h-[38px] min-w-[38px] rounded-xl flex items-center justify-center text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {!isOnline || !authToken ? (
              <div className="rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 p-3 text-xs text-amber-800 dark:text-amber-300 flex items-center gap-2 mb-4">
                <WifiOff className="w-4 h-4 shrink-0" />
                <span>Connect to the internet to invite users or manage shared access.</span>
              </div>
            ) : null}

            <form onSubmit={handleSendShareInvite} className="space-y-3 mb-5">
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Target Username
                </label>
                <input
                  type="text"
                  required
                  value={shareUsername}
                  onChange={(e) => {
                    setShareUsername(e.target.value);
                    setShareError(null);
                  }}
                  placeholder="Enter username (e.g. aisyah)"
                  className="w-full min-h-[42px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 text-sm text-slate-900 dark:text-slate-100"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Access Permission
                </label>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setSharePermission('read')}
                    className={`min-h-[42px] px-3 rounded-xl border text-left transition-colors ${
                      sharePermission === 'read'
                        ? 'border-violet-600 bg-violet-50/70 dark:bg-violet-950/40 text-violet-900 dark:text-violet-200'
                        : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300'
                    }`}
                  >
                    <div className="text-xs font-semibold">Read-only</div>
                    <div className="text-[11px] opacity-75">View items only</div>
                  </button>
                  <button
                    type="button"
                    onClick={() => setSharePermission('edit')}
                    className={`min-h-[42px] px-3 rounded-xl border text-left transition-colors ${
                      sharePermission === 'edit'
                        ? 'border-violet-600 bg-violet-50/70 dark:bg-violet-950/40 text-violet-900 dark:text-violet-200'
                        : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300'
                    }`}
                  >
                    <div className="text-xs font-semibold">Editable</div>
                    <div className="text-[11px] opacity-75">Add &amp; update (no delete)</div>
                  </button>
                </div>
              </div>

              {shareError && (
                <div className="text-xs text-rose-600 dark:text-rose-400 font-medium">
                  {shareError}
                </div>
              )}

              <button
                type="submit"
                disabled={shareSubmitting || !isOnline || !authToken || !shareUsername.trim()}
                className="w-full min-h-[44px] rounded-xl bg-violet-700 hover:bg-violet-800 text-white text-sm font-medium transition-colors disabled:opacity-50"
              >
                {shareSubmitting ? 'Sending Invite…' : 'Send Share Invite'}
              </button>
            </form>

            <div className="border-t border-slate-100 dark:border-slate-800 pt-4 space-y-2.5">
              <h3 className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                Shared With ({outgoingShares.length})
              </h3>

              {outgoingShares.length === 0 ? (
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  You haven&apos;t shared your restock list with anyone yet.
                </p>
              ) : (
                <div className="divide-y divide-slate-100 dark:divide-slate-800 rounded-xl border border-slate-200 dark:border-slate-800 overflow-hidden">
                  {outgoingShares.map((s) => (
                    <div
                      key={s.id}
                      className="p-3 flex items-center justify-between gap-2.5 bg-white dark:bg-slate-900/40"
                    >
                      <div className="min-w-0">
                        <div className="text-xs sm:text-sm font-medium text-slate-900 dark:text-slate-100 truncate">
                          {s.target_display_name} (@{s.target_username})
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                          Status:{' '}
                          <span
                            className={
                              s.status === 'approved'
                                ? 'text-emerald-600 dark:text-emerald-400 font-medium'
                                : s.status === 'declined'
                                ? 'text-rose-600 dark:text-rose-400 font-medium'
                                : 'text-amber-700 dark:text-amber-400 font-medium'
                            }
                          >
                            {s.status === 'approved'
                              ? 'Approved'
                              : s.status === 'declined'
                              ? 'Declined'
                              : 'Pending approval'}
                          </span>
                        </div>
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        <select
                          aria-label={`Access level for ${s.target_username}`}
                          value={s.permission}
                          disabled={!isOnline || !authToken}
                          onChange={(e) =>
                            void onUpdateSharePermission(
                              s.id,
                              e.target.value as SharePermission
                            )
                          }
                          className="min-h-[34px] rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 text-xs text-slate-700 dark:text-slate-200"
                        >
                          <option value="read">Read-only</option>
                          <option value="edit">Editable</option>
                        </select>
                        <button
                          type="button"
                          disabled={!isOnline || !authToken}
                          onClick={() =>
                            setConfirmState({
                              open: true,
                              kind: 'revoke-share',
                              ids: [],
                              shareId: s.id,
                              shareLabel: `@${s.target_username}`,
                              title: 'Remove Share Access',
                              message: `Stop sharing your restock list with @${s.target_username}?`,
                              confirmLabel: 'Remove',
                            })
                          }
                          aria-label={`Remove share with ${s.target_username}`}
                          className="min-h-[34px] min-w-[34px] rounded-lg flex items-center justify-center text-slate-400 hover:text-rose-600 disabled:opacity-50"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Add / Edit Restock Item Modal (Full-screen on Mobile) */}
      {showSheet && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-xs p-0 sm:p-4 overscroll-contain"
          role="dialog"
          aria-modal="true"
          aria-label={editing ? 'Edit Restock Item' : 'Add Restock Item'}
        >
          <div className="w-full h-full sm:h-auto sm:max-w-lg bg-white dark:bg-[#131C22] rounded-none sm:rounded-3xl sm:border border-slate-200 dark:border-slate-800 p-4 sm:p-6 sm:max-h-[90vh] overflow-y-auto overscroll-contain">
            <div className="flex items-center justify-between pb-3 mb-4 border-b border-slate-100 dark:border-slate-800 sm:border-0 sm:pb-0">
              <h2 className="text-base sm:text-lg font-semibold text-slate-900 dark:text-slate-100">
                {editing ? 'Edit Restock Item' : 'Add Restock Item'}
              </h2>
              <button
                type="button"
                onClick={() => setShowSheet(false)}
                aria-label="Close"
                className="min-h-[38px] min-w-[38px] rounded-xl flex items-center justify-center text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {!editing && (
              <div className="mb-3.5">
                <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1.5">
                  Quick-fill common staples
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {HOUSEHOLD_PRESETS.map((p) => (
                    <button
                      key={p.name}
                      type="button"
                      onClick={() => {
                        setName(p.name);
                        setCategory(p.category);
                        setQuantityLabel(p.quantity_label);
                        setIsConsumable(true);
                        setStockStatus('low');
                      }}
                      className="min-h-[32px] px-2.5 rounded-lg bg-slate-100 dark:bg-slate-800 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-violet-50 dark:hover:bg-violet-950/40"
                    >
                      {p.name}
                    </button>
                  ))}
                </div>
              </div>
            )}

            <form onSubmit={handleSaveForm} className="space-y-3.5">
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Item Name
                </label>
                <input
                  type="text"
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="e.g. Bath Soap, Jasmine Rice, Bottled Water"
                  className="w-full min-h-[42px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 text-sm text-slate-900 dark:text-slate-100"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Category
                  </label>
                  <select
                    value={category}
                    onChange={(e) => setCategory(e.target.value)}
                    className="w-full min-h-[42px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 text-sm text-slate-900 dark:text-slate-100"
                  >
                    {RESTOCK_CATEGORIES.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Quantity / Pack
                  </label>
                  <input
                    type="text"
                    value={quantityLabel}
                    onChange={(e) => setQuantityLabel(e.target.value)}
                    placeholder="e.g. 5 kg, 2 bars"
                    className="w-full min-h-[42px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 text-sm text-slate-900 dark:text-slate-100"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Est. Price ({currency}, optional)
                  </label>
                  <FormattedNumberInput
                    value={estimatedPrice}
                    onChange={setEstimatedPrice}
                    placeholder="0"
                    className="w-full min-h-[42px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 text-sm font-mono text-slate-900 dark:text-slate-100"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Stock Indicator
                  </label>
                  <select
                    value={stockStatus}
                    onChange={(e) => setStockStatus(e.target.value as StockStatus)}
                    className="w-full min-h-[42px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 text-sm text-slate-900 dark:text-slate-100"
                  >
                    <option value="out">Out of Stock</option>
                    <option value="low">Running Low</option>
                    <option value="stocked">Stocked</option>
                  </select>
                </div>
              </div>

              <label className="flex items-center gap-3 min-h-[40px] cursor-pointer">
                <input
                  type="checkbox"
                  checked={isConsumable}
                  onChange={(e) => setIsConsumable(e.target.checked)}
                  className="w-4 h-4 rounded accent-violet-700"
                />
                <span className="text-xs sm:text-sm text-slate-700 dark:text-slate-300">
                  Reusable household consumable (keep saved after restocking)
                </span>
              </label>

              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Notes
                </label>
                <input
                  type="text"
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="Preferred brand or store"
                  className="w-full min-h-[42px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 text-sm text-slate-900 dark:text-slate-100"
                />
              </div>

              <div className="pt-2 flex items-center gap-2.5">
                <button
                  type="button"
                  onClick={() => setShowSheet(false)}
                  className="flex-1 min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 text-sm font-medium text-slate-700 dark:text-slate-300"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="flex-1 min-h-[44px] rounded-xl bg-violet-700 hover:bg-violet-800 text-white text-sm font-medium transition-colors"
                >
                  {editing ? 'Save Changes' : 'Save Item'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      <ConfirmDialog
        open={confirmState.open}
        title={confirmState.title}
        message={confirmState.message}
        confirmLabel={confirmState.confirmLabel}
        onCancel={() => setConfirmState((s) => ({ ...s, open: false }))}
        onConfirm={async () => {
          const snapshot = confirmState;
          setConfirmState((s) => ({ ...s, open: false }));
          if (snapshot.kind === 'revoke-share' && snapshot.shareId) {
            await onRevokeShare(snapshot.shareId, snapshot.shareLabel ?? 'user');
          } else {
            await onDeleteItems(snapshot.ids);
            setSelectedIds(new Set());
            setBulkMode(false);
          }
        }}
      />
    </div>
  );
};
