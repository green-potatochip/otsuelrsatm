function admissionCards(paper, setting) {
  const { rows } = paper.admission;
  const track = (kind, percent) => `<div class="ablation-track ${kind}-track" aria-hidden="true"><i style="width:${percent.toFixed(2)}%"></i></div>`;
  const methods = [
    ['dense', 'All ranges', 'Reference', rows.All],
    ['information', 'Log-det', 'Information-aware', rows['Log-det ' + setting]],
    ['time', 'Time-only', 'Matched retention', rows['Time-only ' + setting]],
    ['no-decay', 'w/o decay', 'No forgetting', rows['w/o decay ' + setting]],
    ['no-reweighting', 'w/o reweighting', 'Unit weights', rows['w/o reweighting ' + setting]],
    ['fixed', 'Fixed-set', 'Same ranges', rows['Fixed-set† ' + setting]],
  ];
  return methods.map(([key, title, label, values]) => {
    const [opt, optSD, causal, causalSD, time, timeSD, rate, rateSD] = values;
    const fraction = 100 * time / rows.All[4];
    const ate = (label, value, sd) => `<div class="ablation-metric"><span>${label}</span><b>${value.toFixed(3)} <small>± ${sd.toFixed(3)}</small></b></div>${track('ate', 100*value/0.5)}`;
    return `<article class="admission-card ${key}" data-admission="${key}">
      <div class="admission-card-heading"><h4>${title}</h4><span>${label}</span></div>
      <div class="retention-ring" role="img" aria-label="${rate.toFixed(1)} percent range retention" style="--retention:${rate}%">
        <div><strong>${rate.toFixed(1)}<small>%</small></strong><span>ranges retained</span></div>
      </div>
      <p class="retention-std">± ${rateSD.toFixed(1)} percentage points</p>
      <div class="ablation-ate"><span class="ablation-label">ATE RMSE (m)</span>${ate('Optimized',opt,optSD)}${ate('Causal',causal,causalSD)}</div>
      <div class="ablation-runtime"><span class="ablation-label">Graph-update time</span>
        <strong>${time.toFixed(3)} <small>± ${timeSD.toFixed(3)} ms</small></strong>${track('runtime',fraction)}
        <span class="runtime-comparison">${key === 'dense' ? '100% of baseline update time' : `${fraction.toFixed(1)}% of baseline time · <b>${(100-fraction).toFixed(1)}% lower</b>`}</span>
      </div></article>`;
  }).join('');
}

export function renderExperiments(html, paper) {
  return html.replace('<!-- default-cards -->', admissionCards(paper,'(2, 2)'))
    .replace('<!-- sparse-cards -->', admissionCards(paper,'(5, 5)'));
}
