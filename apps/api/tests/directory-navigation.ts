import assert from 'node:assert/strict';
import { clientCanEdit, directoryGrants, partyGrant } from '../src/modules/businesses/directory-access';
import { findPages } from '../../web/lib/navigation';

export function verifyDirectoryNavigation() {
  const grants = Object.keys(directoryGrants) as (keyof typeof directoryGrants)[];
  assert.equal(partyGrant('customer'), 'CUSTOMER_EDIT');
  assert.equal(partyGrant('vendor'), 'VENDOR_EDIT');
  for (const grant of grants) {
    const staff = { role: 'CLIENT_STAFF', status: 'active', extraAccess: [grant] };
    for (const other of grants) assert.equal(clientCanEdit(staff, other), other === grant);
    assert(!clientCanEdit({ ...staff, status: 'revoked' }, grant));
    assert(!clientCanEdit({ ...staff, role: 'CLIENT_VIEWER' }, grant));
    assert(!clientCanEdit(null, grant));
    for (const role of ['CLIENT_OWNER', 'CLIENT_MANAGER']) {
      assert(clientCanEdit({role, status: 'active', extraAccess: []}, grant));
    }
  }
  const pages = [
    {label: 'Invoice entry', href: '/invoices/new'},
    {label: 'Invoices', href: '/invoices'},
    {label: 'Purchase register', href: '/purchases'},
    {label: 'Journals', href: '/journals'},
  ];
  for (const q of ['where is the invoice register?', 'invouce reguster', 'invoice register kahan hai']) {
    assert.equal(findPages(pages, q)[0]?.href, '/invoices');
  }
  assert.equal(findPages(pages, 'purchase invoice register')[0]?.href, '/purchases');
  assert.equal(findPages(pages, 'new invoice')[0]?.href, '/invoices/new');
  assert.deepEqual(findPages(pages, 'manage users'), []);
  assert.deepEqual(findPages(pages.slice(1), 'new invoice'), []);
  assert.deepEqual(findPages([], 'invoice register'), []);
  console.log('Passed directory grant and scoped page selection checks.');
}
