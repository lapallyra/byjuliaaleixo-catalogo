import React, { useState, useEffect } from "react";
import { Plus, User, Shield, CheckCircle2, XCircle, Search, Edit2 } from "lucide-react";
import { collection, query, getDocs, doc, setDoc, updateDoc } from "../../services/backendDataStore";
import { db } from "../../lib/firebase";
import { AdminUser, UserRole } from "@lapallyra/contracts";
import { AdminFormPageShell } from "./AdminFormPageShell";
import { appToast } from "../AppDialogProvider";

export const UsersTab: React.FC = () => {
  const [users, setUsers] = useState<AdminUser[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchTerm, setSearchTerm] = useState("");
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingUser, setEditingUser] = useState<AdminUser | null>(null);

  // Form State
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<UserRole>("ATENDIMENTO");
  const [active, setActive] = useState(true);

  useEffect(() => {
    fetchUsers();
  }, []);

  const fetchUsers = async () => {
    setLoading(true);
    try {
      const q = query(collection(db, "admin_users"));
      const snap = await getDocs(q);
      const data = snap.docs.map(docSnap => ({ id: docSnap.id, ...docSnap.data() } as AdminUser));
      setUsers(data);
    } catch (error) {
      console.error("Error fetching users:", error);
    }
    setLoading(false);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      if (editingUser?.id) {
        await updateDoc(doc(db, "admin_users", editingUser.id), {
          name,
          email: email.toLowerCase(),
          role,
          active
        });
      } else {
        const id = email.toLowerCase();
        await setDoc(doc(db, "admin_users", id), {
          name,
          email: email.toLowerCase(),
          role,
          active,
          createdAt: new Date().toISOString()
        });
      }
      setIsModalOpen(false);
      appToast("Usuário salvo com sucesso.", "success");
      fetchUsers();
    } catch (error) {
      console.error("Error saving user:", error);
      appToast("Erro ao salvar usuário.", "error");
    }
  };

  const openEdit = (u: AdminUser) => {
    setEditingUser(u);
    setName(u.name);
    setEmail(u.email);
    setRole(u.role);
    setActive(u.active);
    setIsModalOpen(true);
  };

  const openNew = () => {
    setEditingUser(null);
    setName("");
    setEmail("");
    setRole("ATENDIMENTO");
    setActive(true);
    setIsModalOpen(true);
  };

  const filteredUsers = users.filter(u =>
    u.name.toLowerCase().includes(searchTerm.toLowerCase()) ||
    u.email.toLowerCase().includes(searchTerm.toLowerCase())
  );

  if (isModalOpen) {
    return (
      <AdminFormPageShell
        title={editingUser ? "Editar Usuário" : "Novo Usuário"}
        subtitle="Gerencie os dados e o perfil de acesso ao painel"
        breadcrumb={editingUser ? "Usuários / Editar Usuário" : "Usuários / Novo Usuário"}
        onBack={() => setIsModalOpen(false)}
        icon={<User size={16} />}
      >
        <div className="admin-glass-surface rounded-[12px] overflow-hidden">
          <form onSubmit={handleSave} className="p-3 sm:p-4 space-y-4">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5 sm:gap-3">
              <div>
                <label className="admin-form-label">Nome Completo</label>
                <input
                  type="text"
                  required
                  value={name}
                  onChange={e => setName(e.target.value)}
                  className="admin-form-input"
                />
              </div>

              <div>
                <label className="admin-form-label">E-mail de Acesso (Google)</label>
                <input
                  type="email"
                  required
                  value={email}
                  disabled={!!editingUser}
                  onChange={e => setEmail(e.target.value)}
                  className="admin-form-input disabled:bg-slate-50 disabled:text-slate-500"
                />
                {!editingUser && (
                  <p className="text-[12px] text-[#64748B] mt-1">
                    O usuário precisará usar este e-mail do Google para fazer login.
                  </p>
                )}
              </div>

              <div className="md:col-span-2">
                <label className="admin-form-label">Perfil de Acesso</label>
                <select
                  value={role}
                  onChange={e => setRole(e.target.value as UserRole)}
                  className="admin-form-select"
                >
                  <option value="ADMINISTRADOR">Administrador (Acesso Total)</option>
                  <option value="ATENDIMENTO">Atendimento (Clientes, Pedidos, Orçamentos)</option>
                  <option value="PRODUCAO">Produção (Pedidos em Produção, Estoque)</option>
                  <option value="FINANCEIRO">Financeiro (Pagamentos, Relatórios)</option>
                </select>
              </div>
            </div>

            <div className="pt-1">
              <label className="inline-flex items-center gap-3 cursor-pointer">
                <div className={`w-10 h-6 rounded-full p-1 transition-colors ${active ? 'bg-emerald-500' : 'bg-slate-300'}`}>
                  <div className={`w-4 h-4 bg-white rounded-full shadow-sm transition-transform ${active ? 'translate-x-4' : 'translate-x-0'}`} />
                </div>
                <span className="text-[13px] font-semibold text-[#1B2537]">Usuário Ativo</span>
                <input type="checkbox" className="hidden" checked={active} onChange={e => setActive(e.target.checked)} />
              </label>
            </div>

            <div className="pt-3 border-t border-slate-100 flex flex-wrap justify-end gap-2.5">
              <button
                type="button"
                onClick={() => setIsModalOpen(false)}
                className="admin-btn-secondary"
              >
                Cancelar
              </button>
              <button
                type="submit"
                className="admin-btn-primary"
              >
                Salvar Usuário
              </button>
            </div>
          </form>
        </div>
      </AdminFormPageShell>
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <div className="admin-icon-orb w-9 h-9 rounded-[10px] shrink-0">
            <Shield size={16} />
          </div>
          <div className="min-w-0">
            <h2 className="whitespace-nowrap text-[clamp(1.125rem,2vw,1.25rem)] font-semibold text-[#0F2C59] leading-tight">
              Usuários e Permissões
            </h2>
            <p className="text-[12px] text-[#64748B]">
              Gerencie os acessos ao painel administrativo
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={openNew}
          className="admin-btn-primary shrink-0"
        >
          <Plus size={16} />
          Novo Usuário
        </button>
      </div>

      <div className="admin-glass-surface rounded-[12px] overflow-hidden">
        <div className="p-3 sm:p-4 border-b border-slate-100 flex items-center justify-between gap-3">
          <div className="relative w-full sm:max-w-sm">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-[#64748B] pointer-events-none" size={16} />
            <input
              type="text"
              placeholder="Buscar por nome ou e-mail..."
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              className="admin-form-input pl-9"
            />
          </div>
          <span className="text-[12px] font-medium text-[#64748B] whitespace-nowrap shrink-0">
            {filteredUsers.length} usuário(s)
          </span>
        </div>

        {loading ? (
          <div className="p-6 text-center text-[#64748B] text-[13px]">Carregando usuários...</div>
        ) : filteredUsers.length === 0 ? (
          <div className="p-6 text-center text-[#64748B] text-[13px]">
            Nenhum usuário encontrado.
          </div>
        ) : (
          <>
            {/* Mobile Card List */}
            <div className="md:hidden divide-y divide-slate-100">
              {filteredUsers.map(user => (
                <div key={user.id} className="p-3 space-y-2.5">
                  <div className="flex items-start justify-between gap-2.5">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <div className="w-9 h-9 bg-[#0F2C59]/10 text-[#0F2C59] rounded-[10px] flex items-center justify-center font-semibold text-[13px] shrink-0">
                        {user.name.charAt(0).toUpperCase()}
                      </div>
                      <div className="min-w-0">
                        <div className="text-[13px] font-semibold text-[#1B2537] truncate">{user.name}</div>
                        <div className="text-[12px] text-[#64748B] truncate">{user.email}</div>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => openEdit(user)}
                      className="admin-btn-secondary admin-btn-compact shrink-0"
                      title="Editar usuário"
                    >
                      <Edit2 size={16} />
                    </button>
                  </div>
                  <div className="flex items-center justify-between gap-2 pt-1">
                    <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-[8px] text-[12px] font-medium bg-[#0F2C59]/8 text-[#0F2C59] border border-[#0F2C59]/15">
                      <Shield size={14} />
                      {user.role}
                    </span>
                    {user.active ? (
                      <span className="inline-flex items-center gap-1.5 text-emerald-600 text-[12px] font-medium">
                        <CheckCircle2 size={14} /> Ativo
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1.5 text-[#64748B] text-[12px] font-medium">
                        <XCircle size={14} /> Inativo
                      </span>
                    )}
                  </div>
                </div>
              ))}
            </div>

            {/* Desktop Table */}
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="bg-slate-50/80 border-b border-slate-100">
                    <th className="px-4 py-3 text-[12px] font-semibold text-[#64748B]">Usuário</th>
                    <th className="px-4 py-3 text-[12px] font-semibold text-[#64748B]">Perfil de Acesso</th>
                    <th className="px-4 py-3 text-[12px] font-semibold text-[#64748B]">Status</th>
                    <th className="px-4 py-3 text-[12px] font-semibold text-[#64748B] text-right">Ações</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredUsers.map(user => (
                    <tr key={user.id} className="hover:bg-slate-50/60 transition-colors">
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-3">
                          <div className="w-9 h-9 bg-[#0F2C59]/10 text-[#0F2C59] rounded-[10px] flex items-center justify-center font-semibold text-[13px] shrink-0">
                            {user.name.charAt(0).toUpperCase()}
                          </div>
                          <div>
                            <div className="text-[13px] font-semibold text-[#1B2537]">{user.name}</div>
                            <div className="text-[12px] text-[#64748B]">{user.email}</div>
                          </div>
                        </div>
                      </td>
                      <td className="px-4 py-3">
                        <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-[8px] text-[12px] font-medium bg-[#0F2C59]/8 text-[#0F2C59] border border-[#0F2C59]/15">
                          <Shield size={14} />
                          {user.role}
                        </span>
                      </td>
                      <td className="px-4 py-3">
                        {user.active ? (
                          <span className="inline-flex items-center gap-1.5 text-emerald-600 text-[12px] font-medium">
                            <CheckCircle2 size={14} /> Ativo
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1.5 text-[#64748B] text-[12px] font-medium">
                            <XCircle size={14} /> Inativo
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-3 text-right">
                        <button
                          type="button"
                          onClick={() => openEdit(user)}
                          className="admin-btn-ghost admin-btn-compact"
                          title="Editar usuário"
                        >
                          <Edit2 size={16} />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </div>
    </div>
  );
};

