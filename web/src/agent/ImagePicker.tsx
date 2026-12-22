import {useState} from 'react'
import {MAX_IMAGES, prepareImage} from './images'

/** Lets the visitor attach pictures to a request; `images` are data URLs. */
export default function ImagePicker({images, onChange, disabled}: {
  images: string[]
  onChange: (images: string[]) => void
  disabled?: boolean
}) {
  const [error, setError] = useState('')

  const add = async (files: File[]) => {
    setError('')
    try {
      const room = MAX_IMAGES - images.length
      if (files.length > room) setError(`Höchstens ${MAX_IMAGES} Bilder pro Nachricht.`)
      onChange([...images, ...(await Promise.all(files.slice(0, room).map(prepareImage)))])
    } catch (err) {
      setError((err as Error).message)
    }
  }

  return (
    <div style={{marginBottom: '1rem'}}>
      <div style={{display: 'flex', flexWrap: 'wrap', gap: '0.6rem', alignItems: 'center'}}>
        {images.map((src, i) => (
          <div key={i} style={{position: 'relative'}}>
            <img src={src} alt={`Anhang ${i + 1}`} style={{width: '4.5rem', height: '4.5rem', objectFit: 'cover', border: '1px solid var(--color-border)', borderRadius: '2px'}} />
            <button
              type="button" aria-label={`Anhang ${i + 1} entfernen`} disabled={disabled}
              onClick={() => onChange(images.filter((_, j) => j !== i))}
              style={{position: 'absolute', top: 2, right: 2, width: '1.3rem', height: '1.3rem', cursor: 'pointer', background: 'var(--color-background)', color: 'var(--color-text)', border: '1px solid var(--color-border)', borderRadius: '50%', lineHeight: 1}}
            >
              ×
            </button>
          </div>
        ))}
        {images.length < MAX_IMAGES && (
          <label className="btn-outline" style={{padding: '0.4rem 0.9rem', fontSize: '0.7rem', cursor: disabled ? 'default' : 'pointer', opacity: disabled ? 0.5 : 1}}>
            Bild anhängen
            <input
              type="file" accept="image/png,image/jpeg,image/gif,image/webp" multiple hidden disabled={disabled}
              onChange={(e) => {
                void add([...(e.target.files ?? [])])
                e.target.value = ''
              }}
            />
          </label>
        )}
      </div>
      {error && <p style={{color: '#e5867a', fontSize: '0.85rem', marginTop: '0.4rem'}}>{error}</p>}
    </div>
  )
}
