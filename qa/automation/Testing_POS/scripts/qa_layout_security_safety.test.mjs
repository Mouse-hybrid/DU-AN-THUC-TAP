import {test} from 'node:test';
import assert from 'node:assert/strict';
import {decodeBody,cleanDenial} from './qa_layout_security_safety.mjs';
test('non-JSON denial body is preserved and rejected',()=>{const raw='<html>private-fixture</html>';const body=decodeBody(raw);assert.equal(body.raw,raw);assert.equal(body.json,false);assert.equal(cleanDenial(body,['private-fixture']),false);});
test('JSON denial containing fixture data is rejected',()=>{assert.equal(cleanDenial(decodeBody('{"detail":"private-fixture"}'),['private-fixture']),false);});
test('denial with extra response fields is rejected',()=>{assert.equal(cleanDenial(decodeBody('{"detail":"Not found","phone":"redacted-example"}'),[]),false);});
test('contract JSON denial without fixture data accepted',()=>{assert.equal(cleanDenial(decodeBody('{"detail":"Not found"}'),['private-fixture']),true);});
