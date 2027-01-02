function startEdges(){
 if(!guiding||!guidePage().check||document.hidden||pending||edgeTesting)return;
 edgeTesting=true;el('edgeStatus').textContent='Starting edge test…';
 queueEdges();
}
