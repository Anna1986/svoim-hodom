// No network fallbacks. These routes have no equivalent in the test API.
export default function Unavailable() {
  return <section className="section"><h2>Раздел пока недоступен на тестовом стенде</h2>
    <a className="btn" href="#/trips">К путешествиям</a></section>
}
export { Unavailable as PlanningOrders, Unavailable as PlanningOrderView, Unavailable as AdminChat, Unavailable as AdminUser }
export function PlanningHelp() {
  return <p className="muted small">На тестовом стенде отключены заявки, поддержка, приглашения на отдельные события и загрузка внешних карт. Для совместной работы пригласите попутчика в поездку.</p>
}
export function EventMembersSheet({onClose}:{onClose:()=>void}) {
  return <div className="sheet-backdrop"><section className="sheet" role="dialog" aria-label="Приглашения">
    <p>Приглашения на отдельные события пока недоступны.</p>
    <button className="btn" onClick={onClose}>Закрыть</button></section></div>
}
export async function eventPeople():Promise<never> { throw Error('Event invitations disabled') }
export const pendingEventInvite = () => null
export const useSupportUnread = () => 0
export function reachGoalOnce() {}
export function useAnalyticsRoute() {}
export function AnalyticsConsent() { return null }
export { AnalyticsConsent as AnalyticsSettings, AnalyticsConsent as SupportSection, AnalyticsConsent as InvitedEvents }
