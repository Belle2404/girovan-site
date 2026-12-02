// I link di conferma email possono arrivare sulla home: li passa all'area personale.
if (/[?&]code=|[#&](access_token|error)=/.test(location.search + location.hash)) {
  location.replace('account.html' + location.search + location.hash);
}
document.getElementById('year').textContent = new Date().getFullYear();
