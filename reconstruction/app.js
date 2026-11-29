const embeddedPreview = new URLSearchParams(location.search).get('embed') === '1';
if (embeddedPreview) {
  document.body.classList.add('embedded-preview');
  const reportHeight = () => {
    const main = document.querySelector('main');
    if (main) parent.postMessage({ type: 'fzp-reconstruction:resize', height: Math.ceil(main.getBoundingClientRect().height) + 2 }, location.origin);
  };
  new ResizeObserver(reportHeight).observe(document.querySelector('main'));
  window.addEventListener('load', reportHeight);
}
const $ = (id) => document.getElementById(id);
const payload = await fetch('data.json').then((response) => { if (!response.ok) throw new Error('Image data unavailable'); return response.json(); });
const scenes = payload.scenes;
let activeScene = 0;
let activeStage = 0;
let walkthroughPlaying = false;
let revealPlaying = false;
let revealStarted = 0;
let stageStarted = performance.now();
let speed = 1;
const stageNames = ['Capture', 'Calibrate', 'Align', 'Combine', 'Reconstruct'];
const stageCopy = [
  {title:'Start with two measured images.',description:'The same scene is photographed twice through the optics: once without a filter, then with a 532 nm filter. The narrowband capture adds information; it is a separate photograph, not a duplicated green channel.',takeaway:'These are actual RAW-based previews, shown with one fixed display scale. The camera and optics stay in the same positions.'},
  {title:'Make the measurements consistent.',description:'Dedicated black, gray, white and color patterns measure the system’s background, brightness response and color response. Their saved corrections are applied consistently. A final RGB baseline correction is fitted using training scenes only, then held fixed.',takeaway:'Calibration is fixed for each capture state. We do not stretch each scene independently until it looks better. The filtered intensity is displayed in grayscale here.'},
  {title:'Put corresponding details together.',description:'Small shifts between captures matter. A geometric transformation places the filtered measurement in the RGB camera’s coordinate system. Only valid overlapping regions are used for training.',takeaway:'Magenta shows the RGB green-channel measurement; green shows aligned filtered intensity. Similar structures appear lighter where they overlap. The colors are a registration visualization.'},
  {title:'Four channels become one input.',description:'The network receives the fixed RGB baseline’s red, green and blue, together with the separately measured filtered intensity. It learns how to combine those measurements into an RGB reconstruction.',takeaway:'This network diagram is an illustration. The channel images are real measurements; no invented neural feature maps are shown.'},
  {title:'Apply the selected trained model.',description:'The four-channel NAFNet predicts a reconstructed RGB image in one forward pass. This is the recorded batch-8 result from a held-out scene, using the checkpoint selected by validation performance.',takeaway:'The aligned digital reference is used for evaluation, not as a network input. Drag the main image divider to compare the measured input with this result.'}
];
function pair(first, second, left, right, leftNote='', rightNote='') {
  return `<div class="visual-pair"><figure><img src="${first}" alt="${left}"><figcaption>${left}<span>${leftNote}</span></figcaption></figure><figure><img src="${second}" alt="${right}"><figcaption>${right}<span>${rightNote}</span></figcaption></figure></div>`;
}
function networkGraphic() {
  return `<svg viewBox="0 0 180 115" role="img" aria-label="Illustrative connections through a learned restoration network"><g class="network-line"><path d="M7 18L62 26L118 14L174 57M7 44L62 26L118 57L174 57M7 72L62 88L118 57L174 57M7 98L62 88L118 101L174 57M62 26L118 101M62 88L118 14M7 18L62 88M7 98L62 26" fill="none"/></g><g class="network-node"><circle cx="7" cy="18" r="4"/><circle cx="7" cy="44" r="4"/><circle cx="7" cy="72" r="4"/><circle cx="7" cy="98" r="4"/><circle cx="62" cy="26" r="7"/><circle cx="62" cy="88" r="7"/><circle cx="118" cy="14" r="5"/><circle cx="118" cy="57" r="7"/><circle cx="118" cy="101" r="5"/><circle cx="174" cy="57" r="7"/></g><circle class="network-pulse" cx="62" cy="26" r="3"/><circle class="network-pulse" cx="118" cy="57" r="3" style="animation-delay:.6s"/><circle class="network-pulse" cx="174" cy="57" r="3" style="animation-delay:1.1s"/></svg>`;
}
function renderStage() {
  const scene=scenes[activeScene], copy=stageCopy[activeStage], visual=$('stage-visual');
  $('stage-count').textContent=`STAGE ${activeStage+1} OF 5`;
  $('stage-title').textContent=copy.title;
  $('stage-description').textContent=copy.description;
  $('stage-takeaway').textContent=copy.takeaway;
  $('stage-state').textContent=stageNames[activeStage];
  $('stage-panel').setAttribute('aria-labelledby',`tab-${activeStage}`);
  document.querySelectorAll('.stage-tab').forEach((tab,index)=>{ tab.classList.toggle('active',index===activeStage); tab.setAttribute('aria-selected',String(index===activeStage)); tab.tabIndex=index===activeStage?0:-1; });
  $('previous-stage').disabled=activeStage===0;
  $('next-stage').disabled=activeStage===4;
  if(activeStage===0) visual.innerHTML=pair(scene.images.raw,scene.images.filteredRaw,'Unfiltered capture','532 nm filtered capture','RAW preview','RAW preview');
  if(activeStage===1) visual.innerHTML=pair(scene.images.baseline,scene.images.filteredCalibrated,'Fixed RGB baseline','Calibrated filtered','Shared color correction','Intensity, before alignment');
  if(activeStage===2) {
    visual.innerHTML=`<div class="alignment-view"><div class="alignment-image"><img src="${scene.images.calibrated}" alt="Calibrated RGB image"><img class="registration-overlay" id="registration-overlay" src="${scene.images.overlay}" alt="False-color overlay of aligned RGB-green and filtered measurements"></div><label class="alignment-controls">RGB view <input type="range" id="overlay-control" min="0" max="100" value="55" aria-label="Registration overlay opacity"> Alignment overlay</label><p class="align-caption">A visual check of two measured intensity channels. Perfect color cancellation is not expected.</p></div>`;
    $('overlay-control').addEventListener('input',(event)=>{$('registration-overlay').style.opacity=event.target.value/100;});
  }
  if(activeStage===3) {
    const names=['Red','Green','Blue','Filtered'];
    visual.innerHTML=`<div class="channels-network"><div class="channel-stack">${names.map((name,index)=>`<figure><img src="${scene.channels[index]}" alt="${name} measured input channel"><figcaption>${name}</figcaption></figure>`).join('')}</div><div class="network-middle">${networkGraphic()}<p>NAFNet</p><small>17.11M learned parameters</small></div><figure class="network-output"><img src="${scene.images.reconstruction}" alt="Recorded reconstruction"><figcaption>RGB reconstruction</figcaption></figure></div>`;
  }
  if(activeStage===4) visual.innerHTML=`<div class="result-visual"><img src="${scene.images.reconstruction}" alt="Final saved reconstruction for scene ${scene.id}"><div class="result-badge"><span>PSNR ${scene.psnr.toFixed(2)} dB</span><span>SSIM ${scene.ssim.toFixed(3)}</span></div></div>`;
  visual.classList.remove('refresh'); void visual.offsetWidth; visual.classList.add('refresh');
}
function updateDivider(value) {
  const v=Math.max(0,Math.min(100,Number(value)));
  $('comparison-slider').value=String(v);
  $('comparison-slider').setAttribute('aria-valuetext',`${Math.round(v)} percent measured capture, ${Math.round(100-v)} percent reconstruction`);
  $('before-layer').style.clipPath=`inset(0 ${100-v}% 0 0)`;
  $('divider').style.left=`${v}%`;
}
function stopReveal() {
  revealPlaying=false;
  $('reveal-button').setAttribute('aria-pressed','false');
  $('reveal-button').innerHTML='<span class="play-icon" aria-hidden="true">▷</span> Animate reveal';
}
function setWalkthroughPlaying(value) {
  walkthroughPlaying=value;
  stageStarted=performance.now();
  $('walkthrough-play-label').textContent=value?'Pause walkthrough':'Play walkthrough';
  $('walkthrough-play').firstElementChild.textContent=value?'Ⅱ':'▷';
  $('walkthrough-play').setAttribute('aria-pressed',String(value));
}
function setStage(index, manual=true) {
  activeStage=Math.max(0,Math.min(4,index)); stageStarted=performance.now();
  if(manual) setWalkthroughPlaying(false);
  renderStage(); $('timeline-progress').style.width=`${activeStage/5*100}%`;
}
function selectScene(index) {
  activeScene=index;const scene=scenes[index];
  $('before-image').src=scene.images.baseline; $('after-image').src=scene.images.reconstruction;
  $('reference-image').src=scene.images.reference;
  $('scene-title').textContent=scene.title;
  $('scene-psnr').innerHTML=`${scene.psnr.toFixed(2)}<small>dB</small>`;
  $('scene-ssim').textContent=scene.ssim.toFixed(3);
  $('input-score').textContent=`${scene.baselinePsnr.toFixed(2)} dB`;
  $('scene-gain').textContent=`+${(scene.psnr-scene.baselinePsnr).toFixed(2)} dB`;
  $('scene-caption').textContent=`Held-out scene ${scene.id} · shared field of view`;
  document.querySelectorAll('.scene-choice').forEach((button,i)=>button.setAttribute('aria-pressed',String(i===index)));
  stopReveal(); updateDivider(50); $('comparison-frame').classList.remove('zoomed'); $('zoom-button').setAttribute('aria-pressed','false'); $('zoom-button').textContent='Zoom detail'; stageStarted=performance.now(); renderStage();
}
$('scene-selector').innerHTML=scenes.map((scene,index)=>`<button type="button" class="scene-choice" data-scene="${index}" aria-pressed="${index===0}" aria-label="Select ${scene.category.toLowerCase()} test scene ${scene.id}"><img src="${scene.images.reconstruction}" alt=""><span>${scene.category}<small>Scene ${scene.id}</small></span></button>`).join('');
document.querySelectorAll('.scene-choice').forEach((button)=>button.addEventListener('click',()=>selectScene(Number(button.dataset.scene))));
$('comparison-slider').addEventListener('input',(event)=>{stopReveal();updateDivider(event.target.value);});
$('reveal-button').addEventListener('click',()=>{if(revealPlaying){stopReveal();return;}revealPlaying=true;revealStarted=performance.now();$('reveal-button').setAttribute('aria-pressed','true');$('reveal-button').innerHTML='<span class="play-icon" aria-hidden="true">Ⅱ</span> Pause reveal';});
$('zoom-button').addEventListener('click',()=>{const zoomed=$('comparison-frame').classList.toggle('zoomed');$('zoom-button').setAttribute('aria-pressed',String(zoomed));$('zoom-button').textContent=zoomed?'Fit image':'Zoom detail';});
$('comparison-frame').addEventListener('pointermove',(event)=>{if(!$('comparison-frame').classList.contains('zoomed'))return;const r=$('comparison-frame').getBoundingClientRect();$('comparison-frame').style.setProperty('--origin',`${(event.clientX-r.left)/r.width*100}% ${(event.clientY-r.top)/r.height*100}%`);});
$('comparison-frame').addEventListener('pointerleave',()=>{$('comparison-frame').style.setProperty('--origin','50% 50%');});
$('reference-button').addEventListener('click',()=>{const expanded=$('reference-button').getAttribute('aria-expanded')==='true';$('reference-button').setAttribute('aria-expanded',String(!expanded));$('reference-panel').hidden=expanded;$('reference-button').lastElementChild.textContent=expanded?'＋':'−';});
document.querySelectorAll('.stage-tab').forEach((button,index)=>{
  button.addEventListener('click',()=>setStage(index));
  button.addEventListener('keydown',(event)=>{let target;if(event.key==='ArrowRight')target=(activeStage+1)%5;if(event.key==='ArrowLeft')target=(activeStage+4)%5;if(event.key==='Home')target=0;if(event.key==='End')target=4;if(target!==undefined){event.preventDefault();setStage(target);$(`tab-${target}`).focus();}});
});
$('previous-stage').addEventListener('click',()=>setStage(activeStage-1));$('next-stage').addEventListener('click',()=>setStage(activeStage+1));
$('walkthrough-play').addEventListener('click',()=>{if(!walkthroughPlaying&&activeStage===4)setStage(0,false);setWalkthroughPlaying(!walkthroughPlaying);});
$('speed-control').addEventListener('change',(event)=>{speed=Number(event.target.value);stageStarted=performance.now();});
document.addEventListener('visibilitychange',()=>{if(document.hidden){setWalkthroughPlaying(false);stopReveal();}});
function animate(now) {
  if(revealPlaying){const phase=(now-revealStarted)/4600;updateDivider(50+47*Math.sin(phase*Math.PI*2));}
  if(walkthroughPlaying){const elapsed=(now-stageStarted)/(5000/speed);$('timeline-progress').style.width=`${(activeStage+Math.min(elapsed,1))/5*100}%`;if(elapsed>=1){if(activeStage===4){setWalkthroughPlaying(false);$('timeline-progress').style.width='100%';}else setStage(activeStage+1,false);}}
  requestAnimationFrame(animate);
}
scenes.forEach((scene)=>Object.values(scene.images).forEach((url)=>{const image=new Image();image.src=url;}));
selectScene(0);requestAnimationFrame(animate);
