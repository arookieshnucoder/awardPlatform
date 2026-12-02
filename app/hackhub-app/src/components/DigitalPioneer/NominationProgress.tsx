import { Badge, Group, Stepper, Text } from '@mantine/core'
import { useMediaQuery } from '@mantine/hooks'
import type { Idea } from '../../services/ideaService'
import { nominationState } from '../../lib/nominationStatus'

export function NominationSteps({ status, created, inApproval, decision }: {
  status: NonNullable<Idea['approvalStatus']>
  created: string
  inApproval: string
  decision: string
}) {
  const compact = useMediaQuery('(max-width: 48em)')
  return <Stepper active={status === 'pending' ? 1 : 3} color={status === 'rejected' ? 'red' : 'blue'}
    size="sm" mt="lg" mb="lg" orientation={compact ? 'vertical' : 'horizontal'}>
    <Stepper.Step label={created} />
    <Stepper.Step label={inApproval} />
    <Stepper.Step label={decision} />
  </Stepper>
}

export function NominationProgress({ idea }: { idea: Idea }) {
  if (!idea.approvalStatus) return <Badge color="blue">Submitted</Badge>
  const finished = idea.approvalStatus === 'approved' || idea.approvalStatus === 'rejected'
  return <>
    <NominationSteps status={idea.approvalStatus} created="Created" inApproval="In approval"
      decision={finished ? nominationState(idea) : 'Decision'} />
    <Group><Badge color={idea.approvalStatus === 'rejected' ? 'red' : idea.approvalStatus === 'approved' ? 'green' : 'blue'}>{nominationState(idea)}</Badge></Group>
    {idea.approvalReason && <Text mt="sm" style={{ whiteSpace: 'pre-wrap' }}>
      {idea.approvalStatus === 'approved' && <Text component="strong" fw={700} c="#111">HoD Comment </Text>}
      {idea.approvalReason}
    </Text>}
  </>
}
