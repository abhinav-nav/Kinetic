import {Download} from 'lucide-react'

export function LabelerHelp(){
 if(import.meta.env.MODE!=='web'&&document.documentElement.dataset.edition!=='review')return <p>Open a prepared folder, then choose <b>Inspect evidence</b> to check the selected images and start a job on this computer. A configured Sarvam key and explicit approval are required for paid requests.</p>
 if(import.meta.env.MODE!=='web')return <p>Generate a matching label file in the source edition. Run <code>npm run mine -- --folder ./prepared --check</code> first. See docs/mining.md for live settings.</p>
 return <div className="labeler-help">
  <p>For compatible 30 Hz UR5 and SO-101 tabletop recordings of a red cylinder and blue cube. The desktop tool needs Node.js 22.13+ and FFmpeg.</p>
  <a href="/assets/Kinetic-labeler.zip" download="Kinetic-labeler.zip"><Download size={16}/> Download labeler</a>
  <ol>
   <li>Extract the tool outside the dataset. Open a terminal in the extracted folder. Replace <b>./prepared</b> with the path to your folder.</li>
   <li>Preview the selected images and tasks offline. Open the generated HTML to check the exact crops.
    <code>node label.mjs ./prepared --preview</code>
   </li>
   <li>Only if you have permission, run the command below and enter your own key in the terminal. This sends selected crops, tasks, observations and proposed instructions to Sarvam and uses credits.
    <code>node label.mjs ./prepared --use-credits --send-crops</code>
   </li>
   <li>Choose <b>Inspect evidence → Attach label file</b> and select <b>kinetic-labels.json</b>. Check the proposals before exporting training data.</li>
  </ol>
 </div>
}
