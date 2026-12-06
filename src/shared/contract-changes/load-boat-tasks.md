# A computer's load snapshot names the tasks running a boat program

The reply to `inf:computer:load` adds the optional field `boat`: the ids of the tasks that have a program named boat running on that computer, kept for two readings after the last one ends.
The home sets `boat: true` on the work posture of an active task listed there, which the crew animation draws as a small boat.
A computer from before this change sends no `boat`, so its crew shows no boat.
A home from before this change ignores the field.
