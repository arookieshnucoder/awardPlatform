import { afterEach, expect, it, vi } from 'vitest'
import { api } from '../lib/apiClient'
import { awardDirectory, type AwardDefinition } from './awardDirectoryService'

const definition: AwardDefinition = {
  title: { en: 'Quality' }, organizer: 'BD', nominationType: 'team', tracks: [],
  forms: {}, windows: {}, timezone: 'Asia/Shanghai', poolMode: 'separate',
}

afterEach(() => vi.restoreAllMocks())

it('keeps JSON for a normal draft and sends an XLSX and JSON as one multipart request when selected', async () => {
  const create = vi.spyOn(api, 'post').mockResolvedValue({})
  const save = vi.spyOn(api, 'put').mockResolvedValue({})
  await awardDirectory.create('quality', definition)
  await awardDirectory.save('quality', 4, definition)
  expect(create).toHaveBeenCalledWith('/api/v1/award-events', { slug: 'quality', definition })
  expect(save).toHaveBeenCalledWith('/api/v1/award-events/quality/config/draft', { version: 4, definition })

  const workbook = new File(['workbook'], 'staff.xlsx')
  await awardDirectory.create('quality', definition, workbook)
  await awardDirectory.save('quality', 4, definition, workbook)
  for (const [body, request] of [
    [create.mock.calls[1][1], { slug: 'quality', definition }],
    [save.mock.calls[1][1], { version: 4, definition }],
  ] as const) {
    expect(body).toBeInstanceOf(FormData)
    const form = body as FormData
    expect(form.get('roster')).toBe(workbook)
    const metadata = form.get('request') as Blob
    expect(metadata.type).toBe('application/json')
    const json = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader()
      reader.onload = () => resolve(String(reader.result))
      reader.onerror = () => reject(reader.error)
      reader.readAsText(metadata)
    })
    expect(JSON.parse(json)).toEqual(request)
  }
})
