import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { beforeEach, expect, it, vi } from 'vitest'
import { api } from '../../lib/apiClient'
import { EventRoster } from './EventRoster'

vi.mock('../../lib/apiClient', () => ({ api: { get: vi.fn(), put: vi.fn(), post: vi.fn() } }))

const member = {
  profileId: 'employee', name: 'Employee', email: 'employee@example.test', department: 'BD',
  nominee: true, hodId: 'head', hod: false, voter: true, scorer: false, eventAdmin: false,
}
const head = { ...member, profileId: 'head', name: 'Head', email: 'head@example.test', hodId: null, nominee: false, hod: true }
beforeEach(() => { vi.resetAllMocks(); vi.mocked(api.get).mockResolvedValue([member, head]) })

function open() {
  const cache = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(<QueryClientProvider client={cache}><EventRoster slug="spring" userId="owner" locale="en" /></QueryClientProvider>)
}

it('sends a delegated administrator grant only to the selected event', async () => {
  open()
  await screen.findAllByRole('button', { name: 'Edit' })
  fireEvent.change(screen.getByLabelText('Account email'), { target: { value: 'delegate@example.test' } })
  fireEvent.click(screen.getByLabelText('Event administrator'))
  fireEvent.click(screen.getByRole('button', { name: 'Save permissions' }))
  await waitFor(() => expect(api.post).toHaveBeenCalledWith('/api/v1/award-events/spring/workflow/roster', {
    email: 'delegate@example.test', department: '', eventAdmin: true, nominee: false, hodId: null,
    voter: false, scorer: false, hod: false,
  }))
  expect(await screen.findByRole('status')).toHaveTextContent('delegate@example.test')
})

it('clears the assigned HoD when nomination access is revoked and retains the other grants', async () => {
  open()
  fireEvent.click((await screen.findAllByRole('button', { name: 'Edit' }))[0])
  expect(screen.getByLabelText('Assigned HoD')).toHaveValue('head')
  fireEvent.click(screen.getByLabelText('Nominee'))
  expect(screen.queryByLabelText('Assigned HoD')).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'Save permissions' }))
  await waitFor(() => expect(api.put).toHaveBeenCalledWith('/api/v1/award-events/spring/workflow/roster/employee',
    expect.objectContaining({ nominee: false, hodId: null, voter: true, eventAdmin: false })))
})

it('shows imported HoDs as workbook-managed and still offers them when assigning an employee', async () => {
  vi.mocked(api.get).mockResolvedValue([member, { ...head, imported: true }])
  open()
  const imported = (await screen.findByText('Imported from XLSX')).closest('li')!
  expect(within(imported).queryByRole('button', { name: 'Edit' })).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'Edit' }))
  const select = screen.getByLabelText('Assigned HoD')
  expect(within(select).getByRole('option', { name: /head@example.test/ })).toHaveValue('head')
  expect(select).toHaveValue('head')
})
