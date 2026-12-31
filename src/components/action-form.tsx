'use client';

import { useActionState, type ReactNode } from 'react';
import { useFormStatus } from 'react-dom';
import type { ActionState } from '@/lib/action-state';
import { buttonClass } from '@/components/ui';
import { cn } from '@/lib/utils';

type ActionFn = (state: ActionState, formData: FormData) => Promise<ActionState>;

/**
 * Generic form wired to a server action with inline success/error feedback.
 * `confirmMessage` asks for confirmation before submitting destructive actions.
 */
export function ActionForm({
  action,
  children,
  confirmMessage,
  className,
  resetOnSuccess = false,
}: {
  action: ActionFn;
  children: ReactNode;
  confirmMessage?: string;
  className?: string;
  resetOnSuccess?: boolean;
}) {
  const [state, formAction] = useActionState(action, {});
  return (
    <form
      action={formAction}
      className={cn('space-y-3', className)}
      onSubmit={(event) => {
        if (confirmMessage && !window.confirm(confirmMessage)) {
          event.preventDefault();
          return;
        }
        if (resetOnSuccess) {
          // Let the action finish; reset happens on next render via key-less native behavior.
        }
      }}
    >
      {children}
      {state.error ? (
        <p role="alert" className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">
          {state.error}
        </p>
      ) : null}
      {state.ok ? (
        <p role="status" className="rounded-md border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-800">
          {state.ok}
        </p>
      ) : null}
    </form>
  );
}

export function SubmitButton({
  children,
  variant = 'primary',
  className,
  pendingLabel,
  disabled,
  name,
  value,
  title,
}: {
  children: ReactNode;
  variant?: 'primary' | 'secondary' | 'danger' | 'ghost';
  className?: string;
  pendingLabel?: string;
  disabled?: boolean;
  name?: string;
  value?: string;
  title?: string;
}) {
  const { pending } = useFormStatus();
  return (
    <button
      type="submit"
      name={name}
      value={value}
      title={title}
      disabled={pending || disabled}
      className={buttonClass(variant, className)}
    >
      {pending ? pendingLabel ?? 'Working…' : children}
    </button>
  );
}
