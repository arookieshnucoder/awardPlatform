import { useId, useRef, useState } from 'react'
import { IconArrowRight, IconUser, IconUsers, IconX } from '@tabler/icons-react'
import type { AwardDefinition, EntryKind, Locale } from '../../services/awardDirectoryService'
import { NominationFields } from './NominationFields'
import { entryKinds, kindLabel } from './registrationRules'
import './NominationRequirements.css'

export function NominationRequirements({ definition, locale, owner }: { definition: AwardDefinition; locale: Locale; owner?: boolean }) {
  const [kind, setKind] = useState<EntryKind | null>(null)
  const dialog = useRef<HTMLDialogElement>(null)
  const trigger = useRef<HTMLButtonElement | null>(null)
  const titleId = useId()
  const zh = locale === 'zh'
  return <>
    <section className="chapter nomination-requirements">
      <h2>{zh ? '提名材料' : 'Nomination requirements'}</h2>
      {entryKinds(definition.nominationType).map(item => <button className="form-preview-row" key={item} type="button"
        aria-haspopup="dialog" onClick={e => {
          trigger.current = e.currentTarget
          setKind(item)
          dialog.current?.showModal()
        }}>
        {item === 'team' ? <IconUsers size={21} aria-hidden /> : <IconUser size={21} aria-hidden />}
        <strong>{kindLabel(item, locale)}</strong>
        <span>{zh ? '预览表单' : 'Preview form'}</span><IconArrowRight size={18} aria-hidden />
      </button>)}
    </section>
    <dialog ref={dialog} className="creator nomination-preview" aria-labelledby={titleId} onClose={() => {
      setKind(null)
      trigger.current?.focus()
    }}>
      <div className="preview-head">
        <h2 id={titleId}>{kind && kindLabel(kind, locale)}{zh ? '提名表单预览' : ' nomination form preview'}</h2>
        <button type="button" aria-label={zh ? '关闭预览' : 'Close preview'} onClick={() => dialog.current?.close()}><IconX aria-hidden /></button>
      </div>
      {kind && <div className="preview-body"><NominationFields definition={definition} kind={kind} locale={locale} owner={owner} /></div>}
    </dialog>
  </>
}
