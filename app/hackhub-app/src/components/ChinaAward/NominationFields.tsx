import { useId, useState, type ReactNode } from 'react'
import type { AwardDefinition, AwardField, EntryKind, Locale } from '../../services/awardDirectoryService'
import type { Answers, NominationFormats } from '../../services/configuredAwardWorkflow'
import type { NominationAnswer } from '../../lib/nominationFormatting'
import { NominationAnswerEditor } from '../DigitalPioneer/NominationAnswer'
import { PHOTO_ACCEPT } from '../../services/storageService'
import { text } from './awardPresentation'
import { nominationFieldLabel } from './registrationRules'
import { nominationTitleField } from './workflowStage'
import { savedRbcnPromptTranslation } from './rbcnRegistrationTemplate'

const teamMemberPrompt = {
  en: 'Type @ to search for employees. Separate multiple members with ";", or enter names and departments directly.',
  zh: '输入 @ 搜索员工，多位成员用 “;” 分隔，或直接输入姓名和部门。',
}

interface FormEditor {
  title: string
  coordinator: string
  trackId: string
  answers: Answers
  formats: NominationFormats
  disabled: boolean
  changeTitle: (value: string) => void
  changeTrack: (value: string) => void
  changeAnswer: (key: string, value: string) => void
  changeRichAnswer: (key: string, value: string, format?: NominationAnswer) => void
  upload: (field: AwardField, file: File) => void
  filePreview: (field: AwardField, id: string) => ReactNode
  memberPicker: (field: AwardField, placeholder?: string) => ReactNode
}

/** Both the live form and its preview render the same activity definition in field order. */
export function NominationFields({ definition, kind, locale, editor, owner = false }: {
  definition: AwardDefinition; kind: EntryKind; locale: Locale; editor?: FormEditor; owner?: boolean
}) {
  const zh = locale === 'zh'
  const fields = definition.forms[kind] ?? []
  const projectName = nominationTitleField(fields)
  const teamAward = kind === 'team' && fields.some(field => field.useTrackDescription)
  const formId = useId()
  const [previewTrack, setPreviewTrack] = useState(definition.tracks[0]?.id ?? '')
  const trackId = editor?.trackId ?? previewTrack
  const guidance = teamAward ? definition.tracks.find(track => track.id === trackId)?.description : undefined
  const category = <label className="field">{zh ? '提名赛道' : teamAward ? 'Award Category' : 'Award track'}
    <select required value={trackId} onChange={e => (editor?.changeTrack ?? setPreviewTrack)(e.target.value)}>
      {definition.tracks.map(track => <option key={track.id} value={track.id}>{text(track.name, locale)}</option>)}
    </select>
  </label>
  return <>
    {teamAward ? <div className="form-grid">
      <label className="field">{zh ? '团队协调人（Team Coordinator）' : 'Team Coordinator'}
        <input readOnly value={editor?.coordinator ?? ''} />
      </label>
      {category}
    </div> : category}
    {!projectName && <label className="field">{zh ? '提名名称' : 'Nomination title'}
      <input required maxLength={200} value={editor?.title ?? ''} readOnly={!editor} onChange={e => editor?.changeTitle(e.target.value)} />
    </label>}
    {fields.map(field => {
      if (field.ownerOnly && !editor && !owner) return null
      const answer = editor?.answers[field.key]
      const fieldId = `${formId}-${field.key}`
      const value = typeof answer === 'string' ? answer : ''
      const fieldLabel = nominationFieldLabel(field, trackId, locale)
      const label = fieldLabel + (field.required ? ' *' : '')
      const format = editor?.formats[field.key]
      const maxWords = field.maxWords && <small>{zh ? '最多 ' + field.maxWords + ' 词' : 'Up to ' + field.maxWords + ' words'}</small>
      const remaining = field.maxCharacters == null ? null : field.maxCharacters - value.length
      const characterCount = remaining != null && <small id={`${fieldId}-characters`} className="workflow-character-count" data-over-limit={remaining < 0}>
        {remaining < 0 ? (zh ? `超出 ${-remaining} 个字符` : `Over the character limit by ${-remaining}`)
          : (zh ? `还可输入 ${remaining} 个字符` : `Remaining characters · ${remaining}`)}
      </small>
      const trackPrompt = field.useTrackDescription ? guidance : undefined
      const guide = field.guidanceByTrack?.[trackId]
      if (field.type === 'richText') {
        const translated = field.helpZh ?? savedRbcnPromptTranslation(field.help)
        const prompts = { zh: translated || trackPrompt?.zh, en: field.help || trackPrompt?.en || '' }
        const defaultHelp = teamAward ? text(prompts, locale) || prompts.zh
          : [prompts[locale], prompts[zh ? 'en' : 'zh']].filter(Boolean).join('\n')
        const writingHelp = (zh ? guide?.helpZh : guide?.help)?.trim() || defaultHelp
          || (zh ? guide?.help : guide?.helpZh)?.trim()
        const placeholder = writingHelp || (zh ? '输入文本，点击上方按钮设置格式' : 'Enter text and use the toolbar to format it')
        return <div key={field.key} className="field workflow-rich-field">
          {editor ? <NominationAnswerEditor label={fieldLabel} value={value} format={Array.isArray(format) ? format : undefined}
            required={field.required} disabled={editor.disabled} placeholder={placeholder}
            onChange={(text, format) => editor.changeRichAnswer(field.key, text, format)} />
            : <label className="field">{label}<textarea rows={trackPrompt ? 7 : 4} required={field.required} placeholder={placeholder} readOnly /></label>}
          {maxWords}
          {characterCount}
        </div>
      }
      if (field.type === 'members') {
        const coreTeam = kind === 'team' && field.key === 'core_members'
        const placeholder = coreTeam && teamAward ? teamMemberPrompt[locale] : undefined
        if (editor) return <div key={field.key}>{editor.memberPicker(field, placeholder)}</div>
        return <label className="field" key={field.key}>{label}
          {coreTeam
            ? <textarea rows={3} disabled placeholder={placeholder ?? (zh ? '输入 @ 搜索本届成员，多位成员用分号分隔' : 'Type @ to search event members and separate them with semicolons')} />
            : <input type="search" disabled placeholder={zh ? '输入 @ 搜索本届成员' : 'Type @ to search for event members'} />}
        </label>
      }
      if (field.type === 'image' || field.type === 'attachment') {
        const prompt = field.type === 'attachment' &&
          ((zh ? guide?.helpZh : guide?.help)?.trim() || (zh ? field.helpZh : field.help)?.trim()
            || (zh ? guide?.help : guide?.helpZh)?.trim() || (zh ? field.help : field.helpZh)?.trim())
        const promptId = prompt ? `${fieldId}-prompt` : undefined
        return <div key={field.key}>
          <div className="field">
            <label htmlFor={fieldId}>{label}</label>
            {prompt && <p id={promptId} className="workflow-field-guidance">{prompt}</p>}
            <input id={fieldId} type="file" aria-describedby={promptId} disabled={!editor} accept={field.type === 'image' ? PHOTO_ACCEPT
              : kind === 'team' ? (field.allowArchives === false ? '.pdf,.md,.txt' : '.pdf,.md,.txt,.zip') : '.pdf'}
              onChange={e => {
                const file = e.target.files?.[0]
                e.target.value = ''
                if (file) editor?.upload(field, file)
              }} />
          </div>
          {field.type === 'attachment' && field.maxFileMiB && <small>{zh ? '最大 ' : 'Up to '}{field.maxFileMiB} MiB</small>}
          {editor && value && <>
            {editor.filePreview(field, value)}
            <button type="button" className="textlink" onClick={() => editor.changeAnswer(field.key, '')}>{zh ? '移除' : 'Remove'}</button>
          </>}
        </div>
      }
      const trackHelp = text(trackPrompt, locale) || trackPrompt?.zh
      const hint = (field.help || trackHelp) && <div className="workflow-field-guidance">
        {field.help && <p>{field.help}</p>}
        {trackHelp && <p>{trackHelp}</p>}
      </div>
      return <div className={teamAward && field.key === 'recommendation' ? 'field workflow-recommendation-input' : 'field'} key={field.key}>
        <label htmlFor={fieldId}>{label}</label>
        {field.type === 'select' ? <select id={fieldId} required={field.required} value={editor ? value : undefined}
          onChange={e => editor?.changeAnswer(field.key, e.target.value)}>
          <option value="">{zh ? '请选择' : 'Select…'}</option>
          {field.options?.map((option, index) => <option key={index} value={option}>{option}</option>)}
        </select>
          : <input id={fieldId} aria-describedby={remaining == null ? undefined : `${fieldId}-characters`}
              required={field.required} readOnly={!editor} value={value} maxLength={projectName?.key === field.key ? 200 : undefined}
              onChange={e => editor?.changeAnswer(field.key, e.target.value)} />}
        {maxWords}
        {characterCount}
        {hint}
      </div>
    })}
  </>
}
