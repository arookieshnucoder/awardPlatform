import { MantineProvider } from '@mantine/core'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { beforeEach, expect, it, vi } from 'vitest'
import { api } from '../../lib/apiClient'
import { EventRoster } from './EventRoster'

vi.mock('../../lib/apiClient', () => ({ api: { get: vi.fn(), put: vi.fn() } }))

const noGrants = { nominee: false, hod: false, voter: false, scorer: false, eventAdmin: false }
const person = {
  id: 'employee', profileId: 'employee', name: 'Employee', email: 'employee@example.test', department: 'Engineering',
  createdAt: '2026-11-11T03:04:00Z', hodId: null, hodName: '', hodKey: null, owner: false, imported: false, assigned: noGrants, workbook: noGrants,
}
const head = { ...person, id: 'head', profileId: null, hodKey: 'head', name: 'Head', email: 'head@example.test',
  imported: true, workbook: { ...noGrants, hod: true } }
const endpoint = '/api/v1/award-events/spring/workflow/people'
const response = (content = [person, head], page = 0, total = content.length) => ({ content, page, total, pageSize: 10 })

beforeEach(() => {
  vi.resetAllMocks()
  vi.mocked(api.get).mockImplementation(async url =>
    String(url).includes('role=assigned-hod') ? response([head]) : response())
})

function open(options?: { separateVotingRoster?: boolean; scoringEnabled?: boolean }) {
  const cache = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(<MantineProvider env="test"><QueryClientProvider client={cache}>
    <EventRoster slug="spring" userId="owner" locale="en" {...options} />
  </QueryClientProvider></MantineProvider>)
}

it('pages and filters on the server instead of fetching all people', async () => {
  vi.mocked(api.get)
    .mockResolvedValueOnce(response([person], 0, 213))
    .mockResolvedValueOnce(response([{ ...person, name: 'Second page account' }], 1, 213))
  open()
  await screen.findByText('213 people')
  expect(screen.getByRole('columnheader', { name: 'Account created' })).toBeVisible()
  expect(screen.queryByRole('columnheader', { name: 'Event permissions' })).not.toBeInTheDocument()
  expect(screen.getByText('11 Nov 2026, 11:04')).toHaveAttribute('datetime', person.createdAt)
  fireEvent.click(screen.getByRole('button', { name: '2' }))
  expect(await screen.findByText('Second page account')).toBeVisible()
  expect(api.get).toHaveBeenLastCalledWith(endpoint + '?page=1&q=&department=&role=')
  fireEvent.change(screen.getByLabelText('Search by name or email'), { target: { value: 'employee@example.test' } })
  fireEvent.change(screen.getByLabelText('Department'), { target: { value: 'Engineering' } })
  fireEvent.change(screen.getByLabelText('Event permissions'), { target: { value: 'scorer' } })
  await waitFor(() => expect(api.get).toHaveBeenLastCalledWith(endpoint + '?page=0&q=employee%40example.test&department=Engineering&role=scorer'))
})

it('assigns several permissions by profile, with a paginated HoD picker', async () => {
  open()
  fireEvent.click(await screen.findByRole('button', { name: /Edit permissions/ }))
  const dialog = within(screen.getByRole('dialog'))
  expect(dialog.queryByLabelText('Account email')).not.toBeInTheDocument()
  fireEvent.click(dialog.getByRole('checkbox', { name: 'Nomination' }))
  fireEvent.click(dialog.getByRole('checkbox', { name: 'Committee judge' }))
  fireEvent.click(dialog.getByRole('checkbox', { name: 'Voting' }))
  expect(await dialog.findByRole('option', { name: /head@example.test/ })).toHaveValue('head')
  fireEvent.change(dialog.getByLabelText('Assigned HoD'), { target: { value: 'head' } })
  fireEvent.click(dialog.getByRole('button', { name: 'Save permissions' }))
  await waitFor(() => expect(api.put).toHaveBeenCalledWith(endpoint + '/employee', {
    ...noGrants, nominee: true, voter: true, scorer: true, department: 'Engineering', hodId: 'head',
  }))
  expect(await screen.findByText('Permissions saved · Employee')).toBeVisible()
  const workbookRow = screen.getByText('head@example.test').closest('tr')!
  expect(within(workbookRow).getByText('No linked account')).toBeVisible()
})

it('gives admins all permissions by default while retaining explicit selections', async () => {
  open()
  fireEvent.click(await screen.findByRole('button', { name: /Edit permissions/ }))
  const dialog = within(screen.getByRole('dialog'))
  fireEvent.click(dialog.getByRole('checkbox', { name: 'Voting' }))
  fireEvent.click(dialog.getByRole('checkbox', { name: 'Event administrator' }))
  for (const role of ['Nomination', 'HoD approval', 'Voting', 'Committee judge']) {
    expect(dialog.getByRole('checkbox', { name: role })).toBeChecked()
    expect(dialog.getByRole('checkbox', { name: role })).toBeDisabled()
  }
  fireEvent.click(dialog.getByRole('checkbox', { name: 'Event administrator' }))
  expect(dialog.getByRole('checkbox', { name: 'Voting' })).toBeChecked()
  expect(dialog.getByRole('checkbox', { name: 'Committee judge' })).not.toBeChecked()
})

it.each([true, false])('applies creator permissions above the voting roster with scoring enabled=%s', async scoringEnabled => {
  const creator = { ...person, owner: true }
  const delegate = { ...person, id: 'delegate', profileId: 'delegate', name: 'Delegate', email: 'delegate@example.test',
    assigned: { ...noGrants, eventAdmin: true } }
  vi.mocked(api.get).mockResolvedValue(response([creator, delegate]))
  open({ separateVotingRoster: true, scoringEnabled })

  const creatorRow = (await screen.findByText(creator.email)).closest('tr')!
  fireEvent.click(within(creatorRow).getByRole('button', { name: /Edit permissions/i }))
  const dialog = within(screen.getByRole('dialog'))
  expect(dialog.getByRole('checkbox', { name: 'Voting' })).toBeChecked()
  const scorer = dialog.getByRole('checkbox', { name: 'Committee judge' })
  expect(scorer).toBeDisabled()
  if (scoringEnabled) expect(scorer).toBeChecked()
  else expect(scorer).not.toBeChecked()
  fireEvent.click(dialog.getByRole('button', { name: 'Cancel' }))
  const delegateRow = (await screen.findByText(delegate.email)).closest('tr')!
  fireEvent.click(within(delegateRow).getByRole('button', { name: /Edit permissions/i }))
  const delegated = within(screen.getByRole('dialog'))
  expect(delegated.getByRole('checkbox', { name: 'Event administrator' })).toBeChecked()
  const voting = delegated.getByRole('checkbox', { name: 'Voting' })
  expect(voting).not.toBeChecked()
  expect(voting).toBeEnabled()
  const judging = delegated.getByRole('checkbox', { name: 'Committee judge' })
  expect(judging).not.toBeChecked()
  if (scoringEnabled) expect(judging).toBeEnabled()
  else expect(judging).toBeDisabled()
})

it('saves extra voting and scoring permissions for a user outside the voting roster', async () => {
  open({ separateVotingRoster: true })
  fireEvent.click(await screen.findByRole('button', { name: /Edit permissions/ }))
  const dialog = within(screen.getByRole('dialog'))
  fireEvent.click(dialog.getByRole('checkbox', { name: 'Voting' }))
  fireEvent.click(dialog.getByRole('checkbox', { name: 'Committee judge' }))
  fireEvent.click(dialog.getByRole('button', { name: 'Save permissions' }))
  await waitFor(() => expect(api.put).toHaveBeenCalledWith(endpoint + '/employee', {
    ...noGrants, voter: true, scorer: true, department: 'Engineering', hodId: null,
  }))
})
