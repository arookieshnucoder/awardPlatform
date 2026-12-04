import { useEffect, useRef, useState } from 'react'

export type PrizePhoto = { id: string; url?: string } | { key: number; file: File }

const maxPhotos = 5
const maxBytes = 10 * 1024 * 1024
const imageTypes = ['image/jpeg', 'image/png', 'image/webp']

function PhotoPreview({ photo, label }: { photo: PrizePhoto; label: string }) {
  const file = 'file' in photo ? photo.file : undefined
  const [preview, setPreview] = useState('')
  useEffect(() => {
    if (!file) return
    const url = URL.createObjectURL(file)
    setPreview(url)
    return () => URL.revokeObjectURL(url)
  }, [file])
  const url = 'url' in photo ? photo.url : preview
  return url ? <img src={url} alt={label} /> : null
}

export function PrizePhotosInput({ photos, onChange, zh }: {
  photos: PrizePhoto[]; onChange: (photos: PrizePhoto[]) => void; zh: boolean
}) {
  const [problem, setProblem] = useState('')
  const nextKey = useRef(0)
  const add = (files: File[]) => {
    if (!files.length) return
    if (photos.length + files.length > maxPhotos) {
      setProblem(zh ? '最多可上传 5 张奖品照片。' : 'You can upload up to 5 prize photos.')
      return
    }
    if (files.some(file => !file.size || file.size > maxBytes || (file.type && !imageTypes.includes(file.type)))) {
      setProblem(zh ? '请选择不超过 10 MB 的非空 JPEG、PNG 或 WebP 图片。' : 'Choose nonempty JPEG, PNG or WebP images up to 10 MB each.')
      return
    }
    setProblem('')
    onChange([...photos, ...files.map(file => ({ key: nextKey.current++, file }))])
  }
  return <div className="prize-photos-input">
    <label className="field">{zh ? '奖品照片' : 'Prize photos'}
      <input type="file" multiple accept={imageTypes.join(',')} disabled={photos.length >= maxPhotos}
        onChange={event => {
          add(Array.from(event.currentTarget.files ?? []))
          event.currentTarget.value = ''
        }} onPaste={event => {
          const files = Array.from(event.clipboardData.files)
          if (files.length) { event.preventDefault(); add(files) }
        }} />
    </label>
    <p>{zh ? '可选择图片或在上传框粘贴截图，每张最多 10 MB。' : 'Choose images or paste a screenshot into the file input. Up to 10 MB each.'} {photos.length} / {maxPhotos}</p>
    {problem && <p className="form-error" role="alert">{problem}</p>}
    {photos.length > 0 && <ul className="prize-photos">
      {photos.map((photo, index) => {
        const label = zh ? `奖品照片 ${index + 1}` : `Prize photo ${index + 1}`
        return <li key={'id' in photo ? photo.id : photo.key}>
          <PhotoPreview photo={photo} label={label} />
          <button type="button" className="textlink" aria-label={zh ? `移除${label}` : `Remove ${label}`} onClick={() => {
            setProblem('')
            onChange(photos.filter(value => value !== photo))
          }}>{zh ? '移除' : 'Remove'}</button>
        </li>
      })}
    </ul>}
  </div>
}
