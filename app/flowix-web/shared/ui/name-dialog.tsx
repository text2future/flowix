import { useI18n } from '@/lib/i18n';
import { Button } from './button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from './dialog';
import { DialogFooter } from './dialog-footer';
import { Input } from './input';

export function NameDialog({ title, description, name, placeholder, busy, submitLabel, submitDisabled, onNameChange, onSubmit, onClose }: {
  title: string;
  description?: string;
  name: string;
  placeholder?: string;
  busy: boolean;
  submitLabel: string;
  submitDisabled?: boolean;
  onNameChange: (name: string) => void;
  onSubmit: () => void | Promise<void>;
  onClose: () => void;
}) {
  const { t } = useI18n();
  return <Dialog open onOpenChange={(open) => { if (!open && !busy) onClose(); }}>
    <DialogContent className="max-w-sm">
      <DialogHeader>
        <DialogTitle>{title}</DialogTitle>
        {description && <DialogDescription>{description}</DialogDescription>}
      </DialogHeader>
      <form aria-busy={busy} onSubmit={(event) => { event.preventDefault(); void onSubmit(); }}>
        <Input autoFocus aria-label={title} value={name} placeholder={placeholder} disabled={busy}
          onChange={(event) => onNameChange(event.target.value)} />
        <DialogFooter>
          <Button type="button" variant="outline" disabled={busy} onClick={onClose}>{t('dialog.cancel')}</Button>
          <Button type="submit" disabled={busy || submitDisabled || !name.trim()}>{submitLabel}</Button>
        </DialogFooter>
      </form>
    </DialogContent>
  </Dialog>;
}
