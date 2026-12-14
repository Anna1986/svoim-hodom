import { validDate } from '../day'
import { useState } from 'react'
import { Link, Navigate, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { useTripAccess } from '../members'
import { TicketImport } from '../components/TicketImport'
import { setPendingImport } from '../ticketImport'
import { CATEGORIES, CATEGORY_ORDER } from '../db'
import { PageHeader } from '../components/ui'
import { CatIcon, IconChevron } from '../components/icons'

export default function AddItem() {
  const { id } = useParams()
  const navigate = useNavigate()
  const [params] = useSearchParams()
  const date = params.get('date') || ''
  const dateQuery = validDate(date) ? '&date='+date : ''
  const [error, setError] = useState('')
  const access = useTripAccess(id)
  if (!access.canEdit) return <Navigate to={`/trips/${id}`} replace />
  return (
    <>
      <PageHeader title="Что добавить?" back={`/trips/${id}`} />
      <TicketImport big onResult={(r) => {
        if (!r.parsed && r.error.startsWith('Такой файл')) return setError(r.error)
        setPendingImport(r)
        navigate(`/trips/${id}/items/new?category=${r.parsed?.category ?? 'other'}${dateQuery}`, { replace: true })
      }} />
      {error && <p className="error">{error}</p>}
      <p className="muted small">или выберите, что добавить:</p>
      <div className="folders">
        {CATEGORY_ORDER.map((c) => (
          <Link key={c} to={`/trips/${id}/items/new?category=${c}${dateQuery}`} replace className="folder">
            <CatIcon c={c} size={76} className="folder-img" />
            <span className="folder-foot">
              <span className="folder-label">{CATEGORIES[c].one}</span>
              <IconChevron size={18} className="folder-chevron" />
            </span>
          </Link>
        ))}
      </div>
    </>
  )
}
