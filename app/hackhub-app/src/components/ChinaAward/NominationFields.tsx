import { useState, type ReactNode } from 'react'
import type { AwardDefinition, AwardField, EntryKind, Locale } from '../../services/awardDirectoryService'
import type { Answers, NominationFormats } from '../../services/configuredAwardWorkflow'
import type { NominationAnswer } from '../../lib/nominationFormatting'
import { NominationAnswerEditor } from '../DigitalPioneer/NominationAnswer'
import { PHOTO_ACCEPT } from '../../services/storageService'
import { text } from './awardPresentation'
import { nominationTitleField } from './workflowStage'
import { savedRbcnPromptTranslation } from './rbcnRegistrationTemplate'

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
  memberPicker: (field: AwardField) => ReactNode
}

/** Both the live form and its preview render the same activity definition in field order. */
export function NominationFields({ definition, kind, locale, editor }: {
  definition: AwardDefinition; kind: EntryKind; locale: Locale; editor?: FormEditor
}) {
  const zh = locale === 'zh'
  const fields = definition.forms[kind] ?? []
  const projectName = nominationTitleField(fields)
  const teamAward = kind === 'team' && fields.some(field => field.useTrackDescription)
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
      const answer = editor?.answers[field.key]
      const value = typeof answer === 'string' ? answer : ''
      const label = field.label + (field.required ? ' *' : '')
      const format = editor?.formats[field.key]
      const maxWords = field.maxWords && <small>{zh ? '最多 ' + field.maxWords + ' 词' : 'Up to ' + field.maxWords + ' words'}</small>
      const fieldHelp = field.type === 'richText' ? undefined : field.help
      const hint = (fieldHelp || (field.useTrackDescription && guidance)) && <div className="workflow-field-guidance">
        {fieldHelp && <p>{fieldHelp}</p>}
        {field.useTrackDescription && guidance && <>
          {guidance.zh && <p lang="zh">{guidance.zh}</p>}
          {guidance.en && <p lang="en">{guidance.en}</p>}
        </>}
      </div>
      if (field.type === 'richText') {
        const translated = field.helpZh ?? savedRbcnPromptTranslation(field.help)
        const trackPrompt = field.useTrackDescription ? guidance : undefined
        const prompts = { zh: translated || trackPrompt?.zh, en: field.help || trackPrompt?.en }
        const placeholder = [prompts[locale], prompts[zh ? 'en' : 'zh']].filter(Boolean).join('\n') ||
          (zh ? '输入文本，点击上方按钮设置格式' : 'Enter text and use the toolbar to format it')
        return <div key={field.key} className="field workflow-rich-field">
          {editor ? <NominationAnswerEditor label={field.label} value={value} format={Array.isArray(format) ? format : undefined}
            required={field.required} disabled={editor.disabled} placeholder={placeholder}
            onChange={(text, format) => editor.changeRichAnswer(field.key, text, format)} />
            : <label className="field">{label}<textarea rows={trackPrompt ? 7 : 4} required={field.required} placeholder={placeholder} readOnly /></label>}
          {maxWords}
          {value && hint}
        </div>
      }
      if (field.type === 'members') {
        if (editor) return <div key={field.key}>{editor.memberPicker(field)}</div>
        return <label className="field" key={field.key}>{label}
          {kind === 'team' && field.key === 'core_members'
            ? <textarea rows={3} disabled placeholder={zh ? '输入 @ 搜索本届成员，多位成员用分号分隔' : 'Type @ to search event members and separate them with semicolons'} />
            : <input type="search" disabled placeholder={zh ? '输入 @ 搜索本届成员' : 'Type @ to search for event members'} />}
        </label>
      }
      if (field.type === 'image' || field.type === 'attachment') return <div key={field.key}>
        <label className="field">{label}
          <input type="file" disabled={!editor} accept={field.type === 'image' ? PHOTO_ACCEPT
            : kind === 'team' ? (field.allowArchives === false ? '.pdf,.md,.txt' : '.pdf,.md,.txt,.zip') : '.pdf'}
            onChange={e => {
              const file = e.target.files?.[0]
              e.target.value = ''
              if (file) editor?.upload(field, file)
            }} />
        </label>
        {field.type === 'attachment' && field.maxFileMiB && <small>{zh ? '最大 ' : 'Up to '}{field.maxFileMiB} MiB</small>}
        {editor && value && <>
          {editor.filePreview(field, value)}
          <button type="button" className="textlink" onClick={() => editor.changeAnswer(field.key, '')}>{zh ? '移除' : 'Remove'}</button>
        </>}
      </div>
      return <label className={teamAward && field.key === 'recommendation' ? 'field workflow-recommendation-input' : 'field'} key={field.key}>{label}
        {field.type === 'select' ? <select required={field.required} value={editor ? value : undefined}
          onChange={e => editor?.changeAnswer(field.key, e.target.value)}>
          <option value="">{zh ? '请选择' : 'Select…'}</option>
          {field.options?.map((option, index) => <option key={index} value={option}>{option}</option>)}
        </select>
          : <input required={field.required} readOnly={!editor} value={value} maxLength={projectName?.key === field.key ? 200 : undefined}
              onChange={e => editor?.changeAnswer(field.key, e.target.value)} />}
        {maxWords}
        {hint}
      </label>
    })}
  </>
}
