import React, { useState } from 'react';
import { Plus, Trash2, Tag } from 'lucide-react';
import { CustomerTag } from '@lapallyra/contracts';
import { asArray } from '@lapallyra/domain-rules';

interface TagsSectionProps {
  tags: CustomerTag[];
  onChange: (tags: CustomerTag[]) => void;
}

export const TagsSection: React.FC<TagsSectionProps> = ({ tags, onChange }) => {
  const [newTagName, setNewTagName] = useState('');
  const safeTags = asArray<CustomerTag>(tags).filter((t) => t && typeof t === 'object');

  const addTag = () => {
    if (newTagName.trim()) {
      onChange([...safeTags, {
        id: Math.random().toString(),
        name: newTagName.trim(),
        color: '#cca062',
        active: true
      }]);
      setNewTagName('');
    }
  };

  const removeTag = (id: string) => {
    onChange(safeTags.filter(t => t.id !== id));
  };

  return (
    <div className="space-y-3 pt-3 border-t border-slate-200/80">
      <span className="admin-form-label mb-0">Tags comerciais</span>
      <div className="admin-field-with-action">
        <input
          type="text"
          value={newTagName}
          onChange={(e) => setNewTagName(e.target.value)}
          placeholder="Nova tag..."
          className="admin-form-input flex-1"
        />
        <button
          type="button"
          onClick={addTag}
          aria-label="Adicionar tag"
          className="admin-btn-primary w-[38px] h-[38px] p-0 rounded-[10px] inline-flex items-center justify-center cursor-pointer shrink-0"
        >
          <Plus size={16} />
        </button>
      </div>
      <div className="flex flex-wrap gap-2">
        {safeTags.map((tag, idx) => (
          <div key={tag.id || idx} className="bg-indigo-50 text-indigo-700 px-2.5 py-1 rounded-[8px] border border-indigo-200/70 text-[12px] font-medium flex items-center gap-1.5">
            <Tag size={12} />
            <span>{tag.name}</span>
            <button
              type="button"
              onClick={() => removeTag(tag.id)}
              className="hover:text-rose-600 cursor-pointer"
              aria-label={`Remover tag ${tag.name}`}
            >
              <Trash2 size={12} />
            </button>
          </div>
        ))}
      </div>
    </div>
  );
};
