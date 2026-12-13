import { execFileSync } from 'node:child_process'
import { deepStrictEqual } from 'node:assert/strict'
import { loadSpellchecker } from '../../electron/spellchecker.ts'

const both = ['ru-RU', 'en-US']
const queries = [
  ...('превет карова проверрка ашибка ошыбка малако расия севодня пишыт вапрос расказ сдесь зделать ' +
    'Превет ПРЕВЕТ Карова яблоко язык првиет елка ёлко интеренет компютер карандашш клас руский ' +
    'правелно незнаю прграмма чилавек сохронить привет helo wurld Hello hello Helo HELO ' +
    'speling recieve beleive adress teh thier mesage alot wrld helllo accomodate seperate ' +
    'langauge wrold comuter spellling yestarday dont isn’t freind exemple quickk qwertyu ' +
    'tset wich thei sentense writting neccessary goverment begining nite ENGLSH english wrongg ' +
    'радосный искуство абзацц питер масква дабро жызнь учитса афтар малако сылка будующий ' +
    'зелёный обьект ктото севодня тетрадьь вобщем правописние опечаткка КОРОВА')
    .split(' ').map(word => [word, both]),
  ['  helo  ', both], [' ', both], ['helo', []], ['превет', ['RU']],
  ['превет', both, [' Превет ']], ['превет', both],
  ['типоклубб', both, ['Типоклуб']], ['типоклубб', both],
  ['typeclubb', ['en-GB'], ['Typeclub']], ['typeclubb', ['en-GB']],
]
const result = execFileSync('cargo', [
  'test', '--locked', '--manifest-path', 'src-tauri/Cargo.toml',
  'suggestions::tests::electron_comparison', '--', '--ignored', '--nocapture',
], { encoding: 'utf8', env: { ...process.env, TC_SUGGEST_CASES: JSON.stringify(queries.map(([w,l,c = []]) => [w,l,c])) } })
const actual = JSON.parse(result.match(/SUGGESTIONS=(.+)/)[1])
process.env.TYPE_CLUB_RUST_SPELL = '0'
const original = await loadSpellchecker()
const mismatches = []
for (const [i, [word, languages, custom = []]] of queries.entries()) {
  original.syncCustomWords(custom)
  const expected = original.suggestions(word, languages)
  if (JSON.stringify(expected) !== JSON.stringify(actual[i])) mismatches.push({ word, expected, actual: actual[i] })
}
deepStrictEqual(actual.length, queries.length)
deepStrictEqual(mismatches, [])
console.log('Rust matched Electron in order for ' + queries.length + ' queries')
