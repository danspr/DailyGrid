import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  CheckSquare,
  Edit3,
  Eye,
  EyeOff,
  Search,
  Square,
  Trash2,
  UserCheck,
  UserPlus,
  Users,
  UserX,
  X,
} from 'lucide-react';
import type { LocalAccount, ManagedUser } from '../types/app';
import {
  deleteLocalTenantUsers,
  saveLocalAccountCredential,
  updateLocalAccountDetails,
} from '../db/localSqlite';
import { ConfirmDialog } from './ConfirmDialog';
import { useBodyScrollLock } from '../utils/scrollLock';

interface UsersViewProps {
  localAccounts: LocalAccount[];
  authToken: string | null;
  isOnline: boolean;
  onRefreshAccounts: () => Promise<void>;
  onNotify: (text: string) => void;
}

type StatusFilter = 'all' | 'active' | 'disabled';

export const UsersView: React.FC<UsersViewProps> = ({
  localAccounts,
  authToken,
  isOnline,
  onRefreshAccounts,
  onNotify,
}) => {
  const [serverUsers, setServerUsers] = useState<ManagedUser[] | null>(null);
  const [loadingUsers, setLoadingUsers] = useState(false);

  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');

  const [selectMode, setSelectMode] = useState(false);
  const [selectedUsernames, setSelectedUsernames] = useState<string[]>([]);

  const [modalOpen, setModalOpen] = useState(false);
  const [editingUsername, setEditingUsername] = useState<string | null>(null);
  const [usernameInput, setUsernameInput] = useState('');
  const [displayNameInput, setDisplayNameInput] = useState('');
  const [passwordInput, setPasswordInput] = useState('');
  const [showPass, setShowPass] = useState(false);
  const [isActiveInput, setIsActiveInput] = useState(true);
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const [deleteTargetUsernames, setDeleteTargetUsernames] = useState<string[] | null>(null);

  useBodyScrollLock(modalOpen);

  const fetchServerUsers = useCallback(async () => {
    if (!authToken || (typeof navigator !== 'undefined' && !navigator.onLine)) return;
    setLoadingUsers(true);
    try {
      const res = await fetch('/api/auth/users', {
        headers: { Authorization: `Bearer ${authToken}` },
      });
      if (res.ok) {
        const data = (await res.json()) as { users: ManagedUser[] };
        setServerUsers(data.users);
      }
    } catch {
      // Offline or server unavailable: local SQLite accounts remain displayed
    } finally {
      setLoadingUsers(false);
    }
  }, [authToken]);

  useEffect(() => {
    if (isOnline && authToken) {
      fetchServerUsers();
    }
  }, [isOnline, authToken, fetchServerUsers]);

  const users: ManagedUser[] = useMemo(() => {
    if (serverUsers && isOnline && authToken) {
      return serverUsers;
    }
    return localAccounts
      .filter((a) => a.role === 'user')
      .map((a) => ({
        username: a.username,
        display_name: a.display_name,
        role: a.role,
        is_active: a.is_active,
        updated_at: a.updated_at,
      }));
  }, [serverUsers, isOnline, authToken, localAccounts]);

  const counts = useMemo(() => {
    const total = users.length;
    const active = users.filter((u) => u.is_active === 1).length;
    return { total, active, disabled: total - active };
  }, [users]);

  const filteredUsers = useMemo(() => {
    const q = search.trim().toLowerCase();
    return users.filter((u) => {
      if (statusFilter === 'active' && u.is_active !== 1) return false;
      if (statusFilter === 'disabled' && u.is_active === 1) return false;
      if (!q) return true;
      return (
        u.username.toLowerCase().includes(q) ||
        u.display_name.toLowerCase().includes(q)
      );
    });
  }, [users, search, statusFilter]);

  const openAddModal = () => {
    setEditingUsername(null);
    setUsernameInput('');
    setDisplayNameInput('');
    setPasswordInput('');
    setShowPass(false);
    setIsActiveInput(true);
    setFormError(null);
    setModalOpen(true);
  };

  const openEditModal = (u: ManagedUser) => {
    setEditingUsername(u.username);
    setUsernameInput(u.username);
    setDisplayNameInput(u.display_name);
    setPasswordInput('');
    setShowPass(false);
    setIsActiveInput(u.is_active === 1);
    setFormError(null);
    setModalOpen(true);
  };

  const handleSaveUser = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);

    if (!editingUsername) {
      const cleanUser = usernameInput.trim().toLowerCase();
      if (!/^[a-z0-9._-]{3,32}$/.test(cleanUser)) {
        setFormError('Username must be 3–32 characters (letters, numbers, ., _, -).');
        return;
      }
      if (passwordInput.length < 4 || passwordInput.length > 128) {
        setFormError('Password must be 4–128 characters.');
        return;
      }

      setSaving(true);
      try {
        if (isOnline && authToken) {
          const res = await fetch('/api/auth/users', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${authToken}`,
            },
            body: JSON.stringify({
              username: cleanUser,
              displayName: displayNameInput.trim() || cleanUser,
              password: passwordInput,
            }),
          });
          if (!res.ok) {
            const data = (await res.json()) as { error?: string };
            setFormError(data.error || 'Could not register user on server.');
            return;
          }
        }

        await saveLocalAccountCredential({
          username: cleanUser,
          displayName: displayNameInput.trim() || cleanUser,
          role: 'user',
          password: passwordInput,
          autoLockMinutes: 5,
          isActive: 1,
        });

        await onRefreshAccounts();
        await fetchServerUsers();
        setModalOpen(false);
        onNotify(`Registered user @${cleanUser}`);
      } finally {
        setSaving(false);
      }
      return;
    }

    // Edit existing user
    if (passwordInput.length > 0 && (passwordInput.length < 4 || passwordInput.length > 128)) {
      setFormError('New password must be 4–128 characters.');
      return;
    }

    setSaving(true);
    try {
      const cleanDisplay = displayNameInput.trim() || editingUsername;
      const nextActive = isActiveInput ? 1 : 0;

      if (isOnline && authToken) {
        const res = await fetch(`/api/auth/users/${encodeURIComponent(editingUsername)}`, {
          method: 'PATCH',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${authToken}`,
          },
          body: JSON.stringify({
            displayName: cleanDisplay,
            isActive: nextActive,
            ...(passwordInput.length > 0 ? { password: passwordInput } : {}),
          }),
        });
        if (!res.ok) {
          const data = (await res.json()) as { error?: string };
          setFormError(data.error || 'Could not update user on server.');
          return;
        }
      }

      await updateLocalAccountDetails(editingUsername, {
        displayName: cleanDisplay,
        isActive: nextActive,
        ...(passwordInput.length > 0 ? { password: passwordInput } : {}),
      });

      await onRefreshAccounts();
      await fetchServerUsers();
      setModalOpen(false);
      onNotify(`Updated user @${editingUsername}`);
    } finally {
      setSaving(false);
    }
  };

  const handleToggleActive = async (u: ManagedUser) => {
    const nextActive = u.is_active === 1 ? 0 : 1;
    if (isOnline && authToken) {
      const res = await fetch(`/api/auth/users/${encodeURIComponent(u.username)}`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify({ isActive: nextActive }),
      });
      if (!res.ok) return;
    }

    await updateLocalAccountDetails(u.username, { isActive: nextActive });
    await onRefreshAccounts();
    await fetchServerUsers();
    onNotify(
      nextActive === 1 ? `Activated @${u.username}` : `Disabled @${u.username}`
    );
  };

  const handleConfirmDelete = async () => {
    if (!deleteTargetUsernames || deleteTargetUsernames.length === 0) return;
    const targets = deleteTargetUsernames;
    setDeleteTargetUsernames(null);

    if (isOnline && authToken) {
      await fetch('/api/auth/users/bulk-delete', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify({ usernames: targets }),
      });
    }

    await deleteLocalTenantUsers(targets);
    setSelectedUsernames((prev) => prev.filter((u) => !targets.includes(u)));
    setSelectMode(false);
    await onRefreshAccounts();
    await fetchServerUsers();
    onNotify(
      targets.length === 1
        ? `Deleted user @${targets[0]}`
        : `Deleted ${targets.length} users`
    );
  };

  const toggleSelectUsername = (uname: string) => {
    setSelectedUsernames((prev) =>
      prev.includes(uname) ? prev.filter((x) => x !== uname) : [...prev, uname]
    );
  };

  return (
    <div className="space-y-4 sm:space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-xl sm:text-2xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
            User Management
          </h1>
          <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400 mt-0.5">
            Register and maintain accounts permitted to sign in to DailyGrid
          </p>
        </div>

        <button
          type="button"
          onClick={openAddModal}
          className="min-h-[42px] px-4 rounded-xl bg-violet-700 hover:bg-violet-800 text-white text-xs sm:text-sm font-medium flex items-center gap-2 transition-colors"
        >
          <UserPlus className="w-4 h-4" />
          Add User
        </button>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-3 gap-2.5 sm:gap-3">
        <div className="rounded-2xl bg-white dark:bg-[#131C22] border border-slate-200 dark:border-slate-800 p-3 sm:p-4">
          <div className="text-[11px] sm:text-xs text-slate-500 dark:text-slate-400">Registered</div>
          <div className="mt-1 font-mono text-lg sm:text-xl font-bold text-slate-900 dark:text-slate-100 tabular-nums">
            {counts.total}
          </div>
        </div>
        <div className="rounded-2xl bg-white dark:bg-[#131C22] border border-slate-200 dark:border-slate-800 p-3 sm:p-4">
          <div className="text-[11px] sm:text-xs text-slate-500 dark:text-slate-400">Active</div>
          <div className="mt-1 font-mono text-lg sm:text-xl font-bold text-emerald-600 dark:text-emerald-400 tabular-nums">
            {counts.active}
          </div>
        </div>
        <div className="rounded-2xl bg-white dark:bg-[#131C22] border border-slate-200 dark:border-slate-800 p-3 sm:p-4">
          <div className="text-[11px] sm:text-xs text-slate-500 dark:text-slate-400">Disabled</div>
          <div className="mt-1 font-mono text-lg sm:text-xl font-bold text-rose-600 dark:text-rose-400 tabular-nums">
            {counts.disabled}
          </div>
        </div>
      </div>

      {/* Search, Filter & Bulk Actions */}
      <div className="bg-white dark:bg-[#131C22] border border-slate-200 dark:border-slate-800 rounded-2xl p-3 sm:p-3.5 space-y-2.5">
        <div className="flex flex-col sm:flex-row sm:items-center gap-2.5">
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search username or display name…"
              className="w-full min-h-[40px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 pl-9 pr-3 text-xs sm:text-sm text-slate-900 dark:text-slate-100"
            />
          </div>

          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1">
              {(['all', 'active', 'disabled'] as StatusFilter[]).map((f) => (
                <button
                  key={f}
                  type="button"
                  onClick={() => setStatusFilter(f)}
                  className={`min-h-[36px] px-2.5 rounded-lg text-xs font-medium capitalize transition-colors ${
                    statusFilter === f
                      ? 'bg-violet-700 text-white'
                      : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                  }`}
                >
                  {f}
                </button>
              ))}
            </div>

            {users.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  setSelectMode((v) => !v);
                  setSelectedUsernames([]);
                }}
                className={`min-h-[36px] px-2.5 rounded-lg text-xs font-medium border transition-colors ${
                  selectMode
                    ? 'border-violet-600 bg-violet-50 dark:bg-violet-950/40 text-violet-700 dark:text-violet-300'
                    : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300'
                }`}
              >
                {selectMode ? 'Done' : 'Select'}
              </button>
            )}
          </div>
        </div>

        {selectMode && (
          <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setSelectedUsernames(filteredUsers.map((u) => u.username))}
                className="min-h-[34px] px-2.5 rounded-lg bg-slate-100 dark:bg-slate-800 text-xs font-medium text-slate-700 dark:text-slate-200"
              >
                All ({filteredUsers.length})
              </button>
              <button
                type="button"
                onClick={() => setSelectedUsernames([])}
                className="min-h-[34px] px-2.5 rounded-lg bg-slate-100 dark:bg-slate-800 text-xs font-medium text-slate-700 dark:text-slate-200"
              >
                None
              </button>
              <span className="text-xs text-slate-500 dark:text-slate-400">
                {selectedUsernames.length} selected
              </span>
            </div>

            <button
              type="button"
              disabled={selectedUsernames.length === 0}
              onClick={() => setDeleteTargetUsernames(selectedUsernames)}
              className="min-h-[34px] px-3 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-medium flex items-center gap-1.5 disabled:opacity-40"
            >
              <Trash2 className="w-3.5 h-3.5" />
              Delete ({selectedUsernames.length})
            </button>
          </div>
        )}
      </div>

      {/* User List */}
      {loadingUsers && users.length === 0 ? (
        <div className="py-12 text-center text-xs sm:text-sm text-slate-500">
          Loading registered users…
        </div>
      ) : filteredUsers.length === 0 ? (
        <div className="bg-white dark:bg-[#131C22] border border-slate-200 dark:border-slate-800 rounded-2xl p-8 text-center space-y-2.5">
          <div className="w-10 h-10 rounded-xl bg-violet-50 dark:bg-violet-950/50 text-violet-700 dark:text-violet-400 flex items-center justify-center mx-auto">
            <Users className="w-5 h-5" />
          </div>
          <div className="text-sm font-medium text-slate-900 dark:text-slate-100">
            {users.length === 0 ? 'No registered users yet' : 'No matching users'}
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400 max-w-xs mx-auto">
            {users.length === 0
              ? 'Only users added here can log in to DailyGrid for their own Prayer & Wishlist workspace.'
              : 'Adjust your search or status filter.'}
          </p>
        </div>
      ) : (
        <div className="space-y-2.5">
          {filteredUsers.map((u) => {
            const checked = selectedUsernames.includes(u.username);
            const active = u.is_active === 1;
            return (
              <div
                key={u.username}
                className={`bg-white dark:bg-[#131C22] border rounded-2xl p-3.5 sm:p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 transition-colors ${
                  checked
                    ? 'border-violet-600 dark:border-violet-500'
                    : 'border-slate-200 dark:border-slate-800'
                }`}
              >
                <div className="flex items-start sm:items-center gap-3 min-w-0">
                  {selectMode && (
                    <button
                      type="button"
                      onClick={() => toggleSelectUsername(u.username)}
                      aria-label={`Select ${u.username}`}
                      className="min-h-[36px] min-w-[36px] flex items-center justify-center text-violet-700 dark:text-violet-400 shrink-0"
                    >
                      {checked ? (
                        <CheckSquare className="w-5 h-5" />
                      ) : (
                        <Square className="w-5 h-5 text-slate-400" />
                      )}
                    </button>
                  )}

                  <div className="min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                        {u.display_name}
                      </span>
                      <span className="font-mono text-xs text-slate-500 dark:text-slate-400">
                        @{u.username}
                      </span>
                    </div>
                    <div className="mt-0.5 text-[11px] sm:text-xs text-slate-500 dark:text-slate-400 flex items-center gap-1.5 flex-wrap">
                      <span
                        className={
                          active
                            ? 'font-medium text-emerald-600 dark:text-emerald-400'
                            : 'font-medium text-rose-600 dark:text-rose-400'
                        }
                      >
                        {active ? 'Active' : 'Disabled'}
                      </span>
                      <span>·</span>
                      <span>Updated {new Date(u.updated_at).toLocaleDateString()}</span>
                    </div>
                  </div>
                </div>

                <div className="flex items-center gap-1.5 sm:gap-2 self-end sm:self-center shrink-0">
                  <button
                    type="button"
                    onClick={() => handleToggleActive(u)}
                    className="min-h-[36px] px-2.5 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 flex items-center gap-1.5"
                  >
                    {active ? (
                      <>
                        <UserX className="w-3.5 h-3.5 text-amber-600" />
                        <span>Disable</span>
                      </>
                    ) : (
                      <>
                        <UserCheck className="w-3.5 h-3.5 text-emerald-600" />
                        <span>Enable</span>
                      </>
                    )}
                  </button>

                  <button
                    type="button"
                    onClick={() => openEditModal(u)}
                    aria-label={`Edit ${u.username}`}
                    className="min-h-[36px] px-2.5 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 flex items-center gap-1"
                  >
                    <Edit3 className="w-3.5 h-3.5" />
                    <span>Edit</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setDeleteTargetUsernames([u.username])}
                    aria-label={`Delete ${u.username}`}
                    className="min-h-[36px] min-w-[36px] rounded-xl border border-rose-200 dark:border-rose-900/60 text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 flex items-center justify-center"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Add / Edit User Modal */}
      {modalOpen && (
        <div
          className="fixed inset-0 z-[60] flex items-center justify-center bg-black/55 backdrop-blur-xs p-0 sm:p-4 overscroll-contain"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full h-full sm:h-auto sm:max-w-md rounded-none sm:rounded-3xl bg-white dark:bg-[#131C22] sm:border border-slate-200 dark:border-slate-800 flex flex-col justify-between shadow-xl overflow-y-auto overscroll-contain">
            <div className="p-5 sm:p-6 space-y-4">
              <div className="flex items-center justify-between">
                <h2 className="font-display text-lg font-semibold text-slate-900 dark:text-slate-100">
                  {editingUsername ? `Edit @${editingUsername}` : 'Register New User'}
                </h2>
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  aria-label="Close modal"
                  className="min-h-[38px] min-w-[38px] rounded-xl flex items-center justify-center text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <form id="user-form" onSubmit={handleSaveUser} className="space-y-3.5">
                {!editingUsername && (
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                      Username
                    </label>
                    <input
                      type="text"
                      required
                      autoFocus
                      autoCapitalize="none"
                      autoCorrect="off"
                      value={usernameInput}
                      onChange={(e) => setUsernameInput(e.target.value)}
                      placeholder="e.g. ahmad"
                      className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3.5 text-sm text-slate-900 dark:text-slate-100"
                    />
                  </div>
                )}

                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Display Name
                  </label>
                  <input
                    type="text"
                    value={displayNameInput}
                    onChange={(e) => setDisplayNameInput(e.target.value)}
                    placeholder="Full name or nickname"
                    className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3.5 text-sm text-slate-900 dark:text-slate-100"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    {editingUsername
                      ? 'New Password (leave blank to keep current)'
                      : 'Password (min 4 chars)'}
                  </label>
                  <div className="relative">
                    <input
                      type={showPass ? 'text' : 'password'}
                      required={!editingUsername}
                      value={passwordInput}
                      onChange={(e) => setPasswordInput(e.target.value)}
                      placeholder={editingUsername ? 'Optional new password' : 'Enter password'}
                      className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 pl-3.5 pr-11 text-sm text-slate-900 dark:text-slate-100"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPass((v) => !v)}
                      aria-label={showPass ? 'Hide password' : 'Show password'}
                      className="absolute right-1.5 top-1/2 -translate-y-1/2 min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
                    >
                      {showPass ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>

                {editingUsername && (
                  <div className="flex items-center justify-between rounded-xl border border-slate-200 dark:border-slate-700 px-3.5 py-2.5">
                    <div>
                      <div className="text-xs font-medium text-slate-800 dark:text-slate-200">
                        Account Status
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400">
                        {isActiveInput ? 'Permitted to sign in' : 'Blocked from signing in'}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => setIsActiveInput((v) => !v)}
                      className={`min-h-[34px] px-3 rounded-lg text-xs font-medium transition-colors ${
                        isActiveInput
                          ? 'bg-emerald-600 text-white'
                          : 'bg-slate-200 dark:bg-slate-700 text-slate-700 dark:text-slate-200'
                      }`}
                    >
                      {isActiveInput ? 'Active' : 'Disabled'}
                    </button>
                  </div>
                )}

                {formError && (
                  <div
                    role="alert"
                    className="rounded-xl bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-900 px-3 py-2 text-xs text-rose-700 dark:text-rose-300"
                  >
                    {formError}
                  </div>
                )}
              </form>
            </div>

            <div className="p-5 sm:px-6 sm:pb-6 pt-0 flex items-center gap-3">
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="flex-1 min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 text-sm font-medium text-slate-700 dark:text-slate-200"
              >
                Cancel
              </button>
              <button
                type="submit"
                form="user-form"
                disabled={saving}
                className="flex-1 min-h-[44px] rounded-xl bg-violet-700 hover:bg-violet-800 text-white text-sm font-medium disabled:opacity-50"
              >
                {saving ? 'Saving…' : editingUsername ? 'Save Changes' : 'Register User'}
              </button>
            </div>
          </div>
        </div>
      )}

      <ConfirmDialog
        open={Boolean(deleteTargetUsernames && deleteTargetUsernames.length > 0)}
        title="Delete User Account"
        message={
          deleteTargetUsernames && deleteTargetUsernames.length === 1
            ? `Permanently delete @${deleteTargetUsernames[0]} and all their saved Prayer & Wishlist data? This cannot be undone.`
            : `Permanently delete ${deleteTargetUsernames?.length ?? 0} selected users and all their saved Prayer & Wishlist data?`
        }
        confirmLabel="Delete"
        onConfirm={handleConfirmDelete}
        onCancel={() => setDeleteTargetUsernames(null)}
      />
    </div>
  );
};
