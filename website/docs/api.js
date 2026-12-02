if (window.Redoc) {
  Redoc.init('/docs/openapi.yaml', {
    hideDownloadButton: true, disableGoogleFont: true, requiredPropsFirst: true, expandResponses: '200',
    theme: {
      spacing: { sectionHorizontal: 18, sectionVertical: 20 },
      colors: { primary: { main: '#8b441c' }, text: { primary: '#211c17', secondary: '#534a41' } },
      typography: {
        fontSize: '15px', lineHeight: '1.6em', fontFamily: '"Helvetica Neue", Arial, sans-serif',
        headings: { fontFamily: '"Cormorant Garamond", Georgia, serif', fontWeight: '600' },
        links: { color: '#864018' }, code: { fontFamily: 'ui-monospace, Menlo, monospace', wrap: true }
      },
      sidebar: { width: '0px' },
      rightPanel: { backgroundColor: '#26211c', textColor: '#fff2e5' },
      codeBlock: { backgroundColor: '#191511' }
    }
  }, document.querySelector('#reference'), error => {
    if (!error) document.querySelector('#api-fallback').hidden = true;
  });
}
