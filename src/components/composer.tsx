'use client';

import { useState } from 'react';
import { Input, Label, Select, Textarea } from '@/components/ui';

export interface TemplateOption {
  id: string;
  name: string;
  body: string;
}

/** Message textarea with an optional template picker that fills the text. */
export function MessageComposer({
  templates,
  name = 'message_text',
  id = 'message_text',
  label = 'Message',
  required = true,
  defaultValue = '',
}: {
  templates: TemplateOption[];
  name?: string;
  id?: string;
  label?: string;
  required?: boolean;
  defaultValue?: string;
}) {
  const [text, setText] = useState(defaultValue);
  return (
    <div className="space-y-2">
      {templates.length > 0 ? (
        <div>
          <Label htmlFor={`${id}_template`}>Use a template (optional)</Label>
          <Select
            id={`${id}_template`}
            defaultValue=""
            onChange={(event) => {
              const selected = templates.find((tpl) => tpl.id === event.target.value);
              if (selected) setText(selected.body);
              event.target.value = '';
            }}
          >
            <option value="">Choose a template…</option>
            {templates.map((tpl) => (
              <option key={tpl.id} value={tpl.id}>
                {tpl.name}
              </option>
            ))}
          </Select>
        </div>
      ) : null}
      <div>
        <Label htmlFor={id}>{label}</Label>
        <Textarea
          id={id}
          name={name}
          value={text}
          onChange={(event) => setText(event.target.value)}
          required={required}
          maxLength={4096}
          placeholder="Write your message…"
        />
        <p className="mt-1 text-right text-xs text-slate-500">{text.length}/4096</p>
      </div>
    </div>
  );
}

/** Checkbox list of chats for broadcast creation. */
export function ChatChecklist({ chats }: { chats: Array<{ id: string; title: string; type: string }> }) {
  const [selected, setSelected] = useState<string[]>([]);
  const toggle = (id: string) =>
    setSelected((current) => (current.includes(id) ? current.filter((item) => item !== id) : [...current, id]));
  return (
    <fieldset>
      <legend className="text-sm font-medium text-slate-800">Destination chats</legend>
      <div className="mt-1 grid gap-1 sm:grid-cols-2">
        {chats.map((chat) => (
          <label key={chat.id} className="flex items-center gap-2 rounded-md border border-slate-200 px-2 py-1.5 text-sm">
            <Input
              type="checkbox"
              name="chat_ids"
              value={chat.id}
              checked={selected.includes(chat.id)}
              onChange={() => toggle(chat.id)}
              className="mt-0 h-4 w-4 rounded border-slate-300"
            />
            <span className="truncate">
              {chat.title} <span className="text-xs text-slate-500">({chat.type})</span>
            </span>
          </label>
        ))}
      </div>
      <p className="mt-1 text-xs text-slate-500">{selected.length} selected</p>
    </fieldset>
  );
}
