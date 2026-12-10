import { useId, useState } from 'react'
import { Checkbox, NativeSelect, Textarea, TextInput, UnstyledButton } from '@mantine/core'
import { IconArrowDown, IconArrowUp } from '@tabler/icons-react'
import type { AwardDefinition, AwardField, Locale, NominationType, TrackFieldGuidance } from '../../services/awardDirectoryService'
import { text } from './awardPresentation'
import { savedRbcnPromptTranslation } from './rbcnRegistrationTemplate'
import { nominationCharacterCeiling, supportsFieldPrompts } from './registrationRules'

type Tracks = AwardDefinition['tracks']
type Forms = AwardDefinition['forms']
type Criteria = NonNullable<AwardDefinition['criteria']>

interface AwardRuleFieldsProps {
  locale: Locale
  type: NominationType
  tracks: Tracks
  onTracksChange: (tracks: Tracks) => void
  forms: Forms
  onFormsChange: (forms: Forms) => void
  criteria: Criteria
  onCriteriaChange: (criteria: Criteria) => void
  section?: 'tracks' | 'forms' | 'criteria'
}

const fieldTypes = {
  text: { en: 'Short text', zh: '短文本' },
  richText: { en: 'Long text', zh: '长文本' },
  members: { en: 'Member selection', zh: '成员选择' },
  select: { en: 'Single choice', zh: '单选' },
  image: { en: 'Image', zh: '图片' },
  attachment: { en: 'Attachment', zh: '附件' },
} satisfies Record<AwardField['type'], Record<Locale, string>>

function newKey(prefix: 'track' | 'field') {
  // Stable across label edits, including drafts registered over a local HTTP connection.
  return prefix + '_' + crypto.getRandomValues(new Uint32Array(2)).join('_')
}

function replaceAt<T>(rows: T[], index: number, value: T) {
  return rows.map((row, i) => i === index ? value : row)
}

function NominationFieldRow({ field, locale, tracks, onChange, remove }: {
  field: AwardField; locale: Locale; tracks: Tracks; onChange: (field: AwardField) => void; remove: () => void
}) {
  const zh = locale === 'zh'
  const privacyDescriptionId = useId()
  const [open, setOpen] = useState(!field.label)
  const [selectedTrack, setSelectedTrack] = useState('')
  const track = tracks.find(row => row.id === selectedTrack) ?? tracks[0]
  const guide = track && field.guidanceByTrack?.[track.id]
  const isLongText = field.type === 'richText'
  const takesText = field.type === 'text' || isLongText
  const hasPrompts = supportsFieldPrompts(field.type)
  const legacyPromptTranslation = isLongText ? savedRbcnPromptTranslation(field.help) : undefined
  const options = field.options?.length ? field.options : ['']
  const changeType = (kind: AwardField['type']) => {
    const textType = kind === 'text' || kind === 'richText'
    onChange({ ...field, type: kind, options: kind === 'select' ? [''] : undefined,
      maxWords: textType ? field.maxWords : undefined, maxCharacters: textType ? field.maxCharacters : undefined,
      ownerOnly: kind === 'text' ? field.ownerOnly : undefined,
      guidanceByTrack: supportsFieldPrompts(kind) ? field.guidanceByTrack : undefined })
  }
  const changeGuidance = (key: keyof TrackFieldGuidance, value: string) => {
    if (track) onChange({ ...field, guidanceByTrack: { ...field.guidanceByTrack, [track.id]: { ...guide, [key]: value } } })
  }
  return <details className="award-rule-row" open={open} onToggle={(e) => setOpen(e.currentTarget.open)}>
    <summary className="award-rule-toggle">
      {field.label || (zh ? '新字段' : 'New field')} · {fieldTypes[field.type][locale]}{field.required && (zh ? ' · 必填' : ' · Required')}
    </summary>
    <div className="form-grid">
      <TextInput className="field" label={zh ? '字段名称' : 'Field label'} required maxLength={150}
        value={field.label} onChange={(e) => onChange({ ...field, label: e.currentTarget.value })} />
      <NativeSelect className="field" label={zh ? '回答方式' : 'Answer type'} value={field.type}
        data={Object.entries(fieldTypes).map(([value, name]) => ({ value, label: name[locale] }))}
        onChange={(e) => changeType(e.currentTarget.value as AwardField['type'])} />
      {takesText && <TextInput className="field" label={zh ? '字数上限（可选）' : 'Word limit (optional)'}
        type="number" min={1} max={5000} value={field.maxWords ?? ''}
        onChange={(e) => onChange({ ...field, maxWords: e.currentTarget.value ? Number(e.currentTarget.value) : undefined })} />}
      {takesText && <TextInput className="field" label={zh ? '字符上限（可选）' : 'Character limit (optional)'}
        type="number" min={1} max={nominationCharacterCeiling(field)} value={field.maxCharacters ?? ''}
        onChange={e => onChange({ ...field, maxCharacters: e.currentTarget.value ? Number(e.currentTarget.value) : undefined })} />}
    </div>
    {hasPrompts && <div className="form-grid">
      <Textarea className="field" label={zh ? '输入框提示（中文）' : 'Input prompt (Chinese)'} rows={2} maxLength={1000}
        value={field.helpZh ?? legacyPromptTranslation ?? ''}
        onChange={e => onChange({ ...field, helpZh: e.currentTarget.value })} />
      <Textarea className="field" label={zh ? '输入框提示（英文）' : 'Input prompt (English)'} rows={2} maxLength={1000}
        value={field.help ?? ''}
        onChange={e => onChange({ ...field, help: e.currentTarget.value,
          helpZh: field.helpZh ?? legacyPromptTranslation })} />
    </div>}
    {hasPrompts && track && <details className="award-rule-row">
      <summary className="award-rule-toggle">{zh ? '按赛道设置说明（可选）' : 'Track-specific guidance (optional)'}</summary>
      <p>{isLongText
        ? (zh ? '为所选赛道设置字段名的括号说明和输入框提示。留空时沿用默认内容。'
          : 'Set the text in parentheses and the input prompt for the selected track. Leave a field blank to use the default.')
        : (zh ? '为所选赛道设置附件提示。留空时沿用默认提示。'
          : 'Set the attachment prompt for the selected track. Leave it blank to use the default.')}</p>
      <NativeSelect className="field" label={zh ? '配置赛道' : 'Track to configure'} value={track.id}
        data={tracks.map((row, i) => ({ value: row.id, label: text(row.name, locale) || (zh ? '赛道 ' : 'Track ') + (i + 1) }))}
        onChange={e => setSelectedTrack(e.currentTarget.value)} />
      <div className="form-grid">
        {isLongText && <>
          <TextInput className="field" label={zh ? '括号说明（英文）' : 'Parenthetical label (English)'} maxLength={150}
            value={guide?.labelSuffix ?? ''} onChange={e => changeGuidance('labelSuffix', e.currentTarget.value)} />
          <TextInput className="field" label={zh ? '括号说明（中文）' : 'Parenthetical label (Chinese)'} maxLength={150}
            value={guide?.labelSuffixZh ?? ''} onChange={e => changeGuidance('labelSuffixZh', e.currentTarget.value)} />
        </>}
        <Textarea className="field" label={zh ? '赛道输入框提示（英文）' : 'Track input prompt (English)'} rows={3} maxLength={1000}
          value={guide?.help ?? ''} onChange={e => changeGuidance('help', e.currentTarget.value)} />
        <Textarea className="field" label={zh ? '赛道输入框提示（中文）' : 'Track input prompt (Chinese)'} rows={3} maxLength={1000}
          value={guide?.helpZh ?? ''} onChange={e => changeGuidance('helpZh', e.currentTarget.value)} />
      </div>
    </details>}
    {field.type === 'select' && <fieldset>
      <legend>{zh ? '选项' : 'Choices'}</legend>
      {options.map((value, i) => <div key={i} className="award-rule-actions">
        <TextInput className="field" label={(zh ? '选项 ' : 'Choice ') + (i + 1)} maxLength={120} required value={value}
          onChange={(e) => onChange({ ...field, options: replaceAt(options, i, e.currentTarget.value) })} />
        <UnstyledButton type="button" className="quiet" disabled={options.length <= 1}
          aria-label={(zh ? '删除选项 ' : 'Remove choice ') + (i + 1)}
          onClick={() => onChange({ ...field, options: options.filter((_, index) => index !== i) })}>{zh ? '删除' : 'Remove'}</UnstyledButton>
      </div>)}
      <UnstyledButton type="button" className="quiet" disabled={options.length >= 30}
        onClick={() => onChange({ ...field, options: [...options, ''] })}>{zh ? '添加选项' : 'Add choice'}</UnstyledButton>
    </fieldset>}
    <div className="award-rule-actions">
      {field.type === 'text' && <Checkbox label={zh ? '仅活动创建人可见' : 'Event creator only'}
        aria-describedby={privacyDescriptionId}
        description={<span id={privacyDescriptionId}>
          {zh ? '提名人可填写。提名提交后，仅活动创建人可在审批、投票和评分预览中查看此答案。'
            : 'Nominators can fill this in. After submission, only the event creator sees this answer in approval, voting, and scoring previews.'}
        </span>}
        checked={field.ownerOnly === true} onChange={(e) => onChange({ ...field, ownerOnly: e.currentTarget.checked || undefined })} />}
      <Checkbox label={zh ? '必填' : 'Required'} checked={field.required}
        onChange={(e) => onChange({ ...field, required: e.currentTarget.checked })} />
      <UnstyledButton type="button" className="quiet" onClick={remove}>{zh ? '删除字段' : 'Remove field'}</UnstyledButton>
    </div>
  </details>
}

/** Edits draft tracks, forms and criteria while keeping identifiers attached to the same track or question. */
export function AwardRuleFields({ locale, type, tracks, onTracksChange, forms, onFormsChange, criteria, onCriteriaChange, section }: AwardRuleFieldsProps) {
  const zh = locale === 'zh'
  const total = criteria.reduce((sum, item) => sum + item.weight, 0)
  return <>
    {(!section || section === 'tracks') && <fieldset className="award-rule-list">
      <legend>{zh ? '奖项赛道' : 'Award tracks'}</legend>
      <p>{zh ? '请用中文或英文为每条新赛道填写简介，方便参与者选择。' : 'Describe each new track in English or Chinese to help participants choose.'}</p>
      {tracks.map((track, i) => <fieldset className="award-rule-row" key={track.id}>
        <legend>{(zh ? '赛道 ' : 'Track ') + (i + 1)}</legend>
        <div className="form-grid">
          <TextInput className="field" label={zh ? '英文名称' : 'English name'} required maxLength={120} value={track.name.en}
            onChange={(e) => onTracksChange(replaceAt(tracks, i, { ...track, name: { ...track.name, en: e.currentTarget.value } }))} />
          <TextInput className="field" label={zh ? '中文名称' : 'Chinese name'} maxLength={120} value={track.name.zh ?? ''}
            onChange={(e) => onTracksChange(replaceAt(tracks, i, { ...track, name: { ...track.name, zh: e.currentTarget.value } }))} />
          <Textarea className="field" label={zh ? '赛道简介（英文）' : 'English track description'} rows={2} maxLength={5000}
            value={track.description?.en ?? ''}
            onChange={e => onTracksChange(replaceAt(tracks, i, { ...track, description: { ...track.description, en: e.currentTarget.value } }))} />
          <Textarea className="field" label={zh ? '赛道简介（中文）' : 'Chinese track description'} rows={2} maxLength={5000}
            value={track.description?.zh ?? ''}
            onChange={e => onTracksChange(replaceAt(tracks, i, { ...track, description: { en: track.description?.en ?? '', zh: e.currentTarget.value } }))} />
        </div>
        <UnstyledButton type="button" className="quiet" disabled={tracks.length === 1}
          onClick={() => onTracksChange(tracks.filter((_, index) => index !== i))}>{zh ? '删除赛道' : 'Remove track'}</UnstyledButton>
      </fieldset>)}
      <UnstyledButton type="button" className="quiet" disabled={tracks.length >= 24}
        onClick={() => onTracksChange([...tracks, { id: newKey('track'), name: { en: '' } }])}>{zh ? '添加赛道' : 'Add track'}</UnstyledButton>
    </fieldset>}
    {(!section || section === 'forms') && (['team', 'individual'] as const).filter((name) => type === 'both' || type === name).map((name) => {
      const rows = forms[name] ?? []
      const update = (next: AwardField[]) => onFormsChange({ ...forms, [name]: next })
      const move = (from: number, to: number) => {
        const next = [...rows]
        next[from] = rows[to]
        next[to] = rows[from]
        update(next)
      }
      return <fieldset className="award-rule-list" key={name}>
        <legend>{name === 'team' ? (zh ? '团队提名表单' : 'Team nomination form') : (zh ? '个人提名表单' : 'Individual nomination form')}</legend>
        {rows.map((field, i) => {
          const label = field.label || (zh ? '新字段 ' : 'New field ') + (i + 1)
          const up = zh ? `上移 ${label}` : `Move ${label} up`
          const down = zh ? `下移 ${label}` : `Move ${label} down`
          return <div key={field.key} className="nomination-field-order">
            <NominationFieldRow field={field} locale={locale} tracks={tracks}
              onChange={(next) => update(replaceAt(rows, i, next))} remove={() => update(rows.filter((_, index) => index !== i))} />
            <div className="nomination-field-order-actions">
              <UnstyledButton type="button" className="quiet" title={up} aria-label={up} disabled={i === 0} onClick={() => move(i, i - 1)}>
                <IconArrowUp size={16} aria-hidden="true" />
              </UnstyledButton>
              <UnstyledButton type="button" className="quiet" title={down} aria-label={down} disabled={i === rows.length - 1} onClick={() => move(i, i + 1)}>
                <IconArrowDown size={16} aria-hidden="true" />
              </UnstyledButton>
            </div>
          </div>
        })}
        <UnstyledButton type="button" className="quiet" disabled={rows.length >= 40}
          onClick={() => update([...rows, { key: newKey('field'), label: '', type: 'text', required: false }])}>{zh ? '添加字段' : 'Add field'}</UnstyledButton>
      </fieldset>
    })}
    {(!section || section === 'criteria') && <fieldset className="award-rule-list">
      <legend>{zh ? '评分指标' : 'Scoring criteria'}</legend>
      {criteria.map((row, i) => <fieldset className="award-rule-row" key={i}>
        <legend>{(zh ? '指标 ' : 'Criterion ') + (i + 1)}</legend>
        <div className="criterion-heading">
          <TextInput className="field" label={zh ? '指标名称（中文）' : 'Chinese criterion name'}
            required={row.labelZh != null || row.description != null} maxLength={120} value={row.labelZh ?? ''}
            onChange={(e) => onCriteriaChange(replaceAt(criteria, i, { ...row, labelZh: e.currentTarget.value }))} />
          <TextInput className="field" label={zh ? '指标名称（英文）' : 'Criterion name (English)'} required maxLength={120} value={row.label}
            onChange={(e) => onCriteriaChange(replaceAt(criteria, i, { ...row, label: e.currentTarget.value }))} />
          <TextInput className="field" label={zh ? '权重（%）' : 'Weight (%)'} type="number" min={1} max={100} required value={row.weight || ''}
            onChange={(e) => onCriteriaChange(replaceAt(criteria, i, { ...row, weight: Number(e.currentTarget.value) }))} />
        </div>
        <div className="form-grid">
          {(['zh', 'en'] as const).map(language => <Textarea key={language} className="field" rows={2} maxLength={5000}
            label={language === 'zh' ? (zh ? '指标解释（中文）' : 'Criterion explanation (Chinese)')
              : (zh ? '指标解释（英文）' : 'Criterion explanation (English)')}
            required={row.labelZh != null || row.description != null} value={row.description?.[language] ?? ''}
            onChange={(e) => onCriteriaChange(replaceAt(criteria, i, {
              ...row, description: { en: row.description?.en ?? '', zh: row.description?.zh ?? '', [language]: e.currentTarget.value },
            }))} />)}
        </div>
        <UnstyledButton type="button" className="quiet"
          onClick={() => onCriteriaChange(criteria.filter((_, index) => index !== i))}>{zh ? '删除指标' : 'Remove criterion'}</UnstyledButton>
      </fieldset>)}
      <div className="award-rule-actions">
        <UnstyledButton type="button" className="quiet" disabled={criteria.length >= 20}
          onClick={() => onCriteriaChange([...criteria, { label: '', labelZh: '', description: { en: '', zh: '' }, weight: Math.max(0, 100 - total) }])}>{zh ? '添加指标' : 'Add criterion'}</UnstyledButton>
        {criteria.length > 0 && <output aria-live="polite">{zh ? '权重合计 ' : 'Total weight '}{total}% / 100%</output>}
      </div>
    </fieldset>}
  </>
}
