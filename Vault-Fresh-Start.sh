#!/usr/bin/env bash
set -euo pipefail
umask 077
if [[ ${1:-} == --test ]]; then
  db=:memory:
  owner=UDEMO001
  run=(node)
else
  [[ ${1:-} == --clear-directory && $EUID == 0 ]] || { echo 'Use --test or --clear-directory'; exit 2; }
  db=/opt/vault/app/vault-private-recovery.sqlite
  [[ -f "$db" && ! -L "$db" && -f /opt/vault/app/.vault-recovery-installed ]] || exit 1
  owner=$(node --env-file=/opt/vault/vault.env -p 'process.env.ADMIN_SLACK_ID')
  [[ "$owner" =~ ^U[A-Z0-9]{6,}$ ]] || exit 1
  backup=$(mktemp -d /root/vault-before-clear.XXXXXX)
  systemctl stop vault
  trap 'systemctl start vault' EXIT
  cp -a "$db"* "$backup/"
  echo "Private database backup: $backup"
  run=(runuser -u vault -- node)
fi
"${run[@]}" --input-type=module - "$db" "$owner" <<'JS'
import {DatabaseSync} from 'node:sqlite'
import {createHash} from 'node:crypto'
import assert from 'node:assert/strict'
const [, ,path,owner]=process.argv,db=new DatabaseSync(path)
const subject=createHash('sha256').update(owner).digest('hex')
const tables=['roster','access','grants','labels','settings','sync_queue','audit','receipts']
if(path===':memory:'){
 for(const t of tables)db.exec('CREATE TABLE '+t+'(id TEXT); INSERT INTO '+t+' VALUES(1)')
 db.exec("CREATE TABLE invitations(subject TEXT,state TEXT,code TEXT,thread TEXT,options TEXT,at INTEGER);INSERT INTO invitations VALUES ('other','blocked',NULL,'','',0),('third','pending','hash','t','',1)")
 db.prepare("INSERT INTO invitations VALUES(?,'failed','hash','t','',1)").run(subject)
}
db.exec('PRAGMA secure_delete=ON; BEGIN IMMEDIATE')
try{
 for(const t of tables)db.exec('DELETE FROM '+t)
 db.prepare("DELETE FROM invitations WHERE subject=? AND state!='blocked'").run(subject)
 db.exec("UPDATE invitations SET state='expired',code=NULL,thread='',options='' WHERE state!='blocked'")
 assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check,'ok')
 if(path===':memory:'){
 assert.equal(db.prepare("SELECT COUNT(*) AS n FROM invitations WHERE state='blocked'").get().n,1)
 assert.equal(db.prepare("SELECT COUNT(*) AS n FROM invitations WHERE code IS NOT NULL OR subject=?").get(subject).n,0)
 }
 db.exec('COMMIT')
} catch(e){db.exec('ROLLBACK');throw e}
db.close()
console.log(path===':memory:'?'Reset simulation passed':'Directory cleared. Opt-outs and rate limits retained.')
JS
