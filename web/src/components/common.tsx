import * as ToastPrimitive from '@radix-ui/react-toast'
import { type ReactNode } from 'react'
import { AppDialog, DialogTitle } from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'

export function ConfirmDialog({ title, copy, confirm, danger, onClose, onConfirm }: { title: string; copy: string; confirm: string; danger?: boolean; onClose: () => void; onConfirm: () => void }) {
  return <AppDialog size="compact" role="alertdialog" labelledBy="confirm-title" onClose={onClose}><p className="eyebrow">Please confirm</p><DialogTitle id="confirm-title">{title}</DialogTitle><p className="muted confirm-copy">{copy}</p><div className="confirm-actions"><Button variant="outline" autoFocus onClick={onClose}>Keep job</Button><Button variant={danger ? 'destructive' : 'default'} onClick={onConfirm}>{confirm}</Button></div></AppDialog>
}
export function Toast({ message, onClose }: { message: string; onClose: () => void }) {
  return <ToastPrimitive.Provider swipeDirection="right" duration={4000}>
    <ToastPrimitive.Root open onOpenChange={(open) => { if (!open) onClose() }} className="toast" role="status">
      <ToastPrimitive.Title>{message}</ToastPrimitive.Title>
      <ToastPrimitive.Close aria-label="Dismiss notification">×</ToastPrimitive.Close>
    </ToastPrimitive.Root>
    <ToastPrimitive.Viewport />
  </ToastPrimitive.Provider>
}
export function Fact({ label, children }: { label: string; children: ReactNode }) {
  return <div className="flex items-center justify-between gap-4 border-b border-border py-2.5 last:border-0">
    <dt className="text-muted-foreground text-sm">{label}</dt>
    <dd className="text-sm font-medium">{children}</dd>
  </div>
}
