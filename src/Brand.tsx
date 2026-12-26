export function Brand(){
 return <span className="kinetic-brand"><svg aria-hidden="true" viewBox="0 0 39 34" fill="currentColor">
  {[0,11,22].map(dx=><path key={dx} d="M0 32 11 2H17L6 32Z" transform={'translate('+dx+' 0)'}/>)}
 </svg>Kinetic</span>
}
