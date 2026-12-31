import React, { useState } from 'react';
import { CustomerNote } from '@lapallyra/contracts';
import { asArray, safeToDate } from '@lapallyra/domain-rules';

interface NotesSectionProps {
  notes: CustomerNote[];
  onChange: (notes: CustomerNote[]) => void;
  type: 'internal' | 'commercial';
}

export const NotesSection: React.FC<NotesSectionProps> = ({ notes, onChange, type }) => {
  const [newNote, setNewNote] = useState('');
  const safeNotes = asArray<CustomerNote>(notes).filter((n) => n && typeof n === 'object');

  const addNote = () => {
    if (newNote.trim()) {
      onChange([...safeNotes, {
        id: Math.random().toString(),
        date: new Date().toISOString(),
        userId: 'admin',
        userName: 'Admin',
        note: newNote.trim(),
        type: type
      }]);
      setNewNote('');
    }
  };

  return (
    <div className="space-y-3 pt-3 border-t border-slate-200/80">
      <span className="admin-form-label mb-0">
        {type === 'internal' ? 'Observações internas operacionais' : 'Notas comerciais (interações, preferências, oportunidades)'}
      </span>
      <div className="space-y-2.5">
        {safeNotes.map((n, idx) => {
          const parsedDate = safeToDate(n.date);
          return (
            <div key={n.id || idx} className="bg-slate-50/75 p-3 rounded-[10px] border border-slate-200/80 text-[13px] text-[#1B2537]">
              <p className="text-[#64748B] text-[12px] mb-1">
                {parsedDate ? parsedDate.toLocaleDateString("pt-BR") : "---"} - {n.userName || "Sistema"}
              </p>
              {n.note}
            </div>
          );
        })}
        <textarea
          value={newNote}
          onChange={(e) => setNewNote(e.target.value)}
          placeholder={`Adicionar nova nota ${type === 'internal' ? 'interna' : 'comercial'}...`}
          className="admin-form-textarea"
          rows={2}
        />
        <button
          type="button"
          onClick={addNote}
          className="admin-btn-primary w-full h-[38px] rounded-[10px] text-[13px] font-semibold cursor-pointer"
        >
          Adicionar nota
        </button>
      </div>
    </div>
  );
};
