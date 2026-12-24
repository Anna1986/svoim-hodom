import { account,message } from './sync'

export async function request<T>(action:string,fields:object={}):Promise<T>{
  try{return await account.workspace(action,fields) as T}
  catch(e){
    const status=(e as {status?:number}).status
    const reason=status===403?'Доступ закрыт.':status===409?'Данные изменились. Обновите страницу и повторите действие.':message(e)
    throw Object.assign(Error(reason),{status})
  }
}
