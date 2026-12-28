// Resolve the workers' .js specifiers to their TypeScript sources in Node tests.
import {registerHooks} from 'node:module';
import {existsSync} from 'node:fs';
registerHooks({resolve(specifier,context,next){
  if(specifier.startsWith('.')&&specifier.endsWith('.js')&&context.parentURL) {
    const source=new URL(specifier.slice(0,-3)+'.ts',context.parentURL);
    if(existsSync(source))return next(source.href,context);
  }
  return next(specifier,context);
}});
