'use client';

import { useState, type FormEvent } from 'react';
import { Button } from '@shared/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@shared/ui/dialog';
import { Input } from '@shared/ui/input';
import { useI18n } from '@/lib/i18n';

/**
 * Modal for adding a tag, styled after the product's "new table" dialog:
 * type a name, confirm, and the tag is created.
 */
export function TodoAddTagDialog({
  open,
  onOpenChange,
  onCreateTag,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Resolves true when the tag was created. */
  onCreateTag: (name: string) => Promise<boolean>;
}) {
  const { t } = useI18n();
  const [name, setName] = useState('');
  const [saving, setSaving] = useState(false);

  function close() {
    if (saving) return;
    setName('');
    onOpenChange(false);
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const trimmed = name.trim();
    if (!trimmed || saving) return;
    setSaving(true);
    const created = await onCreateTag(trimmed);
    setSaving(false);
    if (created) {
      setName('');
      onOpenChange(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={(next) => { if (next) onOpenChange(true); else close(); }}>
      <DialogContent className="max-w-sm">
        <DialogHeader>
          <DialogTitle>{t('todos.groups.dialogTitle')}</DialogTitle>
          <DialogDescription>{t('todos.groups.dialogDescription')}</DialogDescription>
        </DialogHeader>
        <form aria-busy={saving} onSubmit={(event) => void submit(event)}>
          <Input
            autoFocus
            aria-label={t('todos.groups.placeholder')}
            value={name}
            placeholder={t('todos.groups.placeholder')}
            disabled={saving}
            onChange={(event) => setName(event.target.value)}
          />
          <DialogFooter>
            <Button type="button" variant="outline" disabled={saving} onClick={close}>
              {t('dialog.cancel')}
            </Button>
            <Button type="submit" disabled={saving || !name.trim()}>
              {t(saving ? 'memo.create.creating' : 'todos.groups.create')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
