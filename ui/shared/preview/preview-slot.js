function previewSlot(index,total){
 var next=Math.ceil(index*48/total);
 if(next>=48)return 47;
 if(!next)return 0;
 var before=Math.floor((next-1)*total/48),after=Math.floor(next*total/48);
 return index-before<=after-index?next-1:next;
}
