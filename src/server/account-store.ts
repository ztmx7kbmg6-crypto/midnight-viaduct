import {mkdirSync,chmodSync} from 'node:fs';
import {dirname,resolve} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import type {AccountStore} from '../shared/account-api.js';

export function createLocalAccountStore():AccountStore{
  const path=resolve(process.env.MV_ACCOUNT_DB??'.data/accounts.sqlite');
  mkdirSync(dirname(path),{recursive:true,mode:0o700});
  const db=new DatabaseSync(path);
  chmodSync(path,0o600);
  db.exec('PRAGMA foreign_keys=ON; PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000');
  return {
    first:async<T>(sql:string,...values:(string|number)[])=>db.prepare(sql).get(...values) as T|undefined??null,
    run:async(sql,...values)=>{db.prepare(sql).run(...values);}
  };
}
