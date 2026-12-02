import { Badge, Button, CloseButton, Group, Portal, Stack, Text, Title, UnstyledButton } from '@mantine/core'
import { IconThumbUp } from '@tabler/icons-react'
import { useId, useRef, type ReactNode } from 'react'
import './VoteCart.css'

export function VoteCart({ opened, onChange, count, total, triggerLabel = 'My votes', title = 'My Votes',
  closeLabel = 'Close my votes', locale = 'en', compact = false, children }: {
  opened: boolean; onChange: (opened: boolean) => void; count: number; total: number
  triggerLabel?: string; title?: string; closeLabel?: string; locale?: 'en' | 'zh'; compact?: boolean; children: ReactNode
}) {
  const id = useId()
  const trigger = useRef<HTMLButtonElement>(null)
  const closeButton = useRef<HTMLButtonElement>(null)
  const close = () => {
    onChange(false)
    requestAnimationFrame(() => trigger.current?.focus({ preventScroll: true }))
  }
  const toggle = () => {
    if (opened) close()
    else {
      onChange(true)
      requestAnimationFrame(() => closeButton.current?.focus({ preventScroll: true }))
    }
  }
  return <Portal>
    <Button ref={trigger} className="dp-vote-cart-button" data-compact={compact || undefined} leftSection={<IconThumbUp size={22} />}
      rightSection={<Badge className="dp-vote-cart-count" variant="filled">{count}</Badge>}
      aria-label={locale === 'zh' ? `${triggerLabel}（${count}）` : `${triggerLabel} (${count})`}
      aria-controls={opened ? id : undefined} aria-haspopup="dialog" aria-expanded={opened} onClick={toggle}>
      {triggerLabel}
    </Button>
    {opened && <section id={id} className="dp-vote-cart-panel" data-compact={compact || undefined} role="dialog" aria-modal="false"
      aria-labelledby={id + '-title'} onKeyDown={event => { if (event.key === 'Escape') close() }}>
      <Group className="dp-vote-cart-header" justify="space-between" wrap="nowrap">
        <Title order={2} size="h4" id={id + '-title'} aria-live="polite">{title} ({total})</Title>
        <CloseButton ref={closeButton} aria-label={closeLabel} onClick={close} />
      </Group>
      <div className="dp-vote-cart-body"><Stack gap="md">{children}</Stack></div>
    </section>}
  </Portal>
}

export function VoteCartItem({ title, metadata, onLocate, locateLabel, avatar, children }: {
  title: string; metadata: string; onLocate: () => void; locateLabel: string; avatar?: ReactNode; children: ReactNode
}) {
  return <div className="dp-vote-cart-item" onClick={onLocate}>
    <UnstyledButton className="dp-vote-cart-locate" aria-label={locateLabel}
      onClick={event => { event.stopPropagation(); onLocate() }}>
      <Group wrap="nowrap" align="flex-start">
        {avatar}
        <Stack gap={6} style={{ flex: 1, minWidth: 0 }}>
          <Text fw={700} style={{ overflowWrap: 'anywhere' }} translate="no">{title}</Text>
          <Text size="xs">{metadata}</Text>
        </Stack>
      </Group>
    </UnstyledButton>
    <Group justify="space-between" mt="sm" onClick={event => event.stopPropagation()}>{children}</Group>
  </div>
}
