// highlight.js 11.13.0, BSD-3-Clause (see LICENSE). Only this file is ours: it registers the languages.
// No INI/TOML grammar: it takes most of a minute on a few hundred lines such as `a.a.a.`.
import hljs from './core.js'
import bash from './languages/bash.js'
import c from './languages/c.js'
import cpp from './languages/cpp.js'
import csharp from './languages/csharp.js'
import css from './languages/css.js'
import dart from './languages/dart.js'
import dockerfile from './languages/dockerfile.js'
import go from './languages/go.js'
import graphql from './languages/graphql.js'
import java from './languages/java.js'
import javascript from './languages/javascript.js'
import json from './languages/json.js'
import kotlin from './languages/kotlin.js'
import less from './languages/less.js'
import lua from './languages/lua.js'
import makefile from './languages/makefile.js'
import markdown from './languages/markdown.js'
import objectivec from './languages/objectivec.js'
import perl from './languages/perl.js'
import php from './languages/php.js'
import powershell from './languages/powershell.js'
import properties from './languages/properties.js'
import python from './languages/python.js'
import r from './languages/r.js'
import ruby from './languages/ruby.js'
import rust from './languages/rust.js'
import scala from './languages/scala.js'
import scss from './languages/scss.js'
import sql from './languages/sql.js'
import swift from './languages/swift.js'
import typescript from './languages/typescript.js'
import vbnet from './languages/vbnet.js'
import xml from './languages/xml.js'
import yaml from './languages/yaml.js'

hljs.registerLanguage('bash', bash)
hljs.registerLanguage('c', c)
hljs.registerLanguage('cpp', cpp)
hljs.registerLanguage('csharp', csharp)
hljs.registerLanguage('css', css)
hljs.registerLanguage('dart', dart)
hljs.registerLanguage('dockerfile', dockerfile)
hljs.registerLanguage('go', go)
hljs.registerLanguage('graphql', graphql)
hljs.registerLanguage('java', java)
hljs.registerLanguage('javascript', javascript)
hljs.registerLanguage('json', json)
hljs.registerLanguage('kotlin', kotlin)
hljs.registerLanguage('less', less)
hljs.registerLanguage('lua', lua)
hljs.registerLanguage('makefile', makefile)
hljs.registerLanguage('markdown', markdown)
hljs.registerLanguage('objectivec', objectivec)
hljs.registerLanguage('perl', perl)
hljs.registerLanguage('php', php)
hljs.registerLanguage('powershell', powershell)
hljs.registerLanguage('properties', properties)
hljs.registerLanguage('python', python)
hljs.registerLanguage('r', r)
hljs.registerLanguage('ruby', ruby)
hljs.registerLanguage('rust', rust)
hljs.registerLanguage('scala', scala)
hljs.registerLanguage('scss', scss)
hljs.registerLanguage('sql', sql)
hljs.registerLanguage('swift', swift)
hljs.registerLanguage('typescript', typescript)
hljs.registerLanguage('vbnet', vbnet)
hljs.registerLanguage('xml', xml)
hljs.registerLanguage('yaml', yaml)
export default hljs
